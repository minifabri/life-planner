// Edge Function: l'assistente («dot») di Life Planner (technical-design.md, 9.11, D85).
// Autenticazione: il token dell'utente, verificato qui nel codice (come `tmdb`). La chiave API di OpenAI di
// ciascuno sta in Vault (`assistant:<owner_id>`, funzioni `assistant_*_key`, solo service role) e non arriva
// mai al client. Verso OpenAI partono i messaggi scritti nel dot e, se il modello li chiede con uno strumento
// in sola lettura (`get_agenda`, `get_lists`, `get_meals`, `get_movies`, `get_wardrobe`), i dati delle sezioni che la persona ha consentito (incremento 56).
// Non scrive mai nulla: gli strumenti `propose_*` (incremento 57) controllano gli argomenti e restituiscono proposte,
// che l'app mostra come schede e salva lei, con il suo Annulla, dopo la conferma di chi la usa.
//
// Azioni (POST, JSON):
//   { action: "save_key", key }          → { ok: true, key_hint, model }   (la chiave è provata chiamando OpenAI)
//   { action: "remove_key" }             → { ok: true }
//   { action: "models" }                 → { models: { id }[] }
//   { action: "chat", messages }         → { text, proposals }
// Errori: { error: <codice> } con i codici `not_enabled`, `no_key`, `invalid_key`, `rate_limited`, `upstream`.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  MAX_TOOL_ROUNDS,
  WRITE_SECTION,
  buildInstructions,
  chatModels,
  cleanMessages,
  extractText,
  extractToolCalls,
  followUpInput,
  isPlausibleApiKey,
  isWriteTool,
  keyHint,
  localDateString,
  normalizeSettings,
  parseRange,
  parseToolArgs,
  pickDefaultModel,
  planProposal,
  readAgenda,
  readLists,
  readMeals,
  readMovies,
  readProposalContext,
  readWardrobe,
  toolOutput,
  toolsFor,
} from "./assistant.gen.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OPENAI = "https://api.openai.com/v1";
const TIMEOUT_MS = 60_000;
const DEFAULT_TZ = "Europe/Rome";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Raw = Record<string, unknown>;
type Db = ReturnType<typeof createClient>;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "metodo non consentito" }, 405);

  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const { data: auth } = await db.auth.getUser(token);
  const owner = auth?.user?.id;
  if (!owner) return json({ error: "non autorizzato" }, 401);

  let input: Raw;
  try {
    input = await req.json();
  } catch {
    return json({ error: "richiesta non valida" }, 400);
  }

  try {
    switch (input.action) {
      case "save_key":
        return await saveKey(db, owner, String(input.key ?? ""));
      case "remove_key": {
        await db.rpc("assistant_delete_key", { p_owner: owner });
        await db.from("assistant_settings").update({ key_hint: null, model: null, enabled: false }).eq("owner_id", owner);
        return json({ ok: true });
      }
      case "models": {
        const key = await getKey(db, owner);
        if (!key) return json({ error: "no_key" });
        const list = await listModels(key);
        if ("error" in list) return json(list);
        return json({ models: chatModels(list.models).map((m) => ({ id: m.id })) });
      }
      case "chat":
        return await chat(db, owner, input.messages);
      default:
        return json({ error: "richiesta non valida" }, 400);
    }
  } catch {
    return json({ error: "upstream" });
  }
});

async function getKey(db: Db, owner: string): Promise<string> {
  const { data } = await db.rpc("assistant_get_key", { p_owner: owner });
  return typeof data === "string" ? data.trim() : "";
}

async function saveKey(db: Db, owner: string, raw: string): Promise<Response> {
  const key = raw.trim();
  if (!isPlausibleApiKey(key)) return json({ error: "invalid_key" });
  const list = await listModels(key);
  if ("error" in list) return json(list);
  const { data: row } = await db.from("assistant_settings").select("model").eq("owner_id", owner).maybeSingle();
  const available = chatModels(list.models).map((m) => m.id);
  // Si tiene il modello già scelto se l'account lo ha ancora; altrimenti il più recente.
  const model = row?.model && available.includes(row.model) ? row.model : pickDefaultModel(list.models);
  if (!model) return json({ error: "no_models" });
  const { error: keyError } = await db.rpc("assistant_set_key", { p_owner: owner, p_key: key });
  if (keyError) return json({ error: "upstream" });
  const hint = keyHint(key);
  const { error } = await db.from("assistant_settings").upsert({ owner_id: owner, key_hint: hint, model }, { onConflict: "owner_id" });
  if (error) return json({ error: "upstream" });
  return json({ ok: true, key_hint: hint, model });
}

async function listModels(key: string): Promise<{ models: { id: string; created: number }[] } | { error: string }> {
  const res = await openai(key, "/models", { method: "GET" });
  if (res.status === 401 || res.status === 403) return { error: "invalid_key" };
  if (res.status === 429) return { error: "rate_limited" };
  if (!res.ok) return { error: "upstream" };
  const body = (await res.json()) as { data?: { id?: unknown; created?: unknown }[] };
  const models = (body.data ?? [])
    .filter((m) => typeof m.id === "string")
    .map((m) => ({ id: m.id as string, created: typeof m.created === "number" ? m.created : 0 }));
  return { models };
}

async function chat(db: Db, owner: string, rawMessages: unknown): Promise<Response> {
  const { data: row } = await db.from("assistant_settings").select("*").eq("owner_id", owner).maybeSingle();
  const settings = normalizeSettings(row);
  // Il server ricontrolla consenso e accensione: il client non basta.
  if (!settings.enabled || !settings.consented_at || !settings.model) return json({ error: "not_enabled" });
  const key = await getKey(db, owner);
  if (!key) return json({ error: "no_key" });
  const messages = cleanMessages(rawMessages);
  if (messages.length === 0) return json({ error: "richiesta non valida" }, 400);

  const { data: profile } = await db.from("profiles").select("timezone").eq("owner_id", owner).maybeSingle();
  const tz = (profile?.timezone as string | undefined) ?? DEFAULT_TZ;
  const today = localDateString(new Date(), tz);
  const instructions = buildInstructions({ tone: settings.tone, sections: settings.sections, today, timezone: tz });
  const tools = toolsFor(settings.sections);

  const proposals: unknown[] = [];
  let input: unknown[] = messages.map((m) => ({ role: m.role, content: m.content }));
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    // All'ultimo giro niente strumenti: il modello deve rispondere con ciò che ha.
    const withTools = tools.length > 0 && round < MAX_TOOL_ROUNDS;
    const res = await openai(key, "/responses", {
      method: "POST",
      body: JSON.stringify({ model: settings.model, instructions, input, store: false, ...(withTools ? { tools } : {}) }),
    });
    if (res.status === 401 || res.status === 403) return json({ error: "invalid_key" });
    if (res.status === 429) return json({ error: "rate_limited" });
    if (!res.ok) return json({ error: "upstream" });
    const body = await res.json();
    const calls = withTools ? extractToolCalls(body) : [];
    if (calls.length === 0) {
      const text = extractText(body);
      return text ? json({ text, proposals }) : json({ error: "upstream" });
    }
    const outputs = await Promise.all(calls.map((c) => runTool(db, owner, settings, tz, today, proposals, c.name, c.arguments)));
    input = followUpInput(input, calls, outputs);
  }
  return json({ error: "upstream" });
}

/** Esegue uno strumento in sola lettura; un errore diventa un risultato che il modello può spiegare, mai un'eccezione. */
async function runTool(db: Db, owner: string, settings: ReturnType<typeof normalizeSettings>, tz: string, today: string, proposals: unknown[], name: string, rawArgs: string): Promise<string> {
  try {
    if (!toolsFor(settings.sections).some((t: { name: string }) => t.name === name)) return toolOutput({ error: "Strumento non disponibile: non hai accesso a queste sezioni." });
    const args = parseToolArgs(rawArgs);
    if (name === "get_agenda") {
      const range = parseRange({ from: typeof args.from === "string" ? args.from : null, to: typeof args.to === "string" ? args.to : null }, today);
      if (!range.ok) return toolOutput({ error: range.error });
      return toolOutput(await readAgenda(db, owner, tz, today, range.value, settings.sections));
    }
    if (name === "get_lists") return toolOutput(await readLists(db, owner, settings.sections));
    if (name === "get_meals") {
      const range = parseRange({ from: typeof args.from === "string" ? args.from : null, to: typeof args.to === "string" ? args.to : null }, today);
      if (!range.ok) return toolOutput({ error: range.error });
      if ((Date.parse(range.value.to) - Date.parse(range.value.from)) / 864e5 + 1 > 14) return toolOutput({ error: "Al massimo 14 giorni per richiesta." });
      return toolOutput(await readMeals(db, owner, range.value));
    }
    if (name === "get_movies") return toolOutput(await readMovies(db, owner));
    if (name === "get_wardrobe") return toolOutput(await readWardrobe(db, owner, today));
    if (isWriteTool(name)) {
      // Solo per controllare i doppioni: nessuna scrittura.
      const extra = await readProposalContext(db, owner, name, today);
      const [openShopping, wantedWishlist] = await Promise.all([
        name === "propose_shopping" ? db.from("shopping_items").select("name").eq("owner_id", owner).eq("checked", false).is("deleted_at", null) : null,
        name === "propose_wishlist" ? db.from("wishlist_items").select("name, brand").eq("owner_id", owner).eq("status", "wanted").is("deleted_at", null) : null,
      ]);
      const result = planProposal(name, args, {
        id: crypto.randomUUID(),
        mode: settings.sections[WRITE_SECTION[name]].mode,
        today,
        tz,
        openShopping: openShopping?.data ?? [],
        wantedWishlist: wantedWishlist?.data ?? [],
        ...extra,
      });
      if (!result.ok) return toolOutput({ error: result.error });
      if (result.proposal) proposals.push(result.proposal);
      return toolOutput({ ok: true, messaggio: result.message, nota: "Non è stato salvato nulla: lo fa l'app dopo la conferma." });
    }
    return toolOutput({ error: "Strumento sconosciuto." });
  } catch {
    return toolOutput({ error: "Non sono riuscito a leggere i dati. Riprova tra poco." });
  }
}

async function openai(key: string, path: string, init: RequestInit): Promise<Response> {
  return await fetch(`${OPENAI}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

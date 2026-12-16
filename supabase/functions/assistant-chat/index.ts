// Edge Function: l'assistente («dot») di Life Planner (technical-design.md, 9.11, D85).
// Autenticazione: il token dell'utente, verificato qui nel codice (come `tmdb`). La chiave API di OpenAI di
// ciascuno sta in Vault (`assistant:<owner_id>`, funzioni `assistant_*_key`, solo service role) e non arriva
// mai al client. Verso OpenAI partono solo i messaggi scritti nel dot: in questa versione nessun dato dell'app.
//
// Azioni (POST, JSON):
//   { action: "save_key", key }          → { ok: true, key_hint, model }   (la chiave è provata chiamando OpenAI)
//   { action: "remove_key" }             → { ok: true }
//   { action: "models" }                 → { models: { id }[] }
//   { action: "chat", messages }         → { text }
// Errori: { error: <codice> } con i codici `not_enabled`, `no_key`, `invalid_key`, `rate_limited`, `upstream`.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildInstructions, chatModels, cleanMessages, extractText, isPlausibleApiKey, keyHint, normalizeSettings, pickDefaultModel } from "./assistant.gen.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OPENAI = "https://api.openai.com/v1";
const TIMEOUT_MS = 60_000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Raw = Record<string, unknown>;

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

async function getKey(db: ReturnType<typeof createClient>, owner: string): Promise<string> {
  const { data } = await db.rpc("assistant_get_key", { p_owner: owner });
  return typeof data === "string" ? data.trim() : "";
}

async function saveKey(db: ReturnType<typeof createClient>, owner: string, raw: string): Promise<Response> {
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

async function chat(db: ReturnType<typeof createClient>, owner: string, rawMessages: unknown): Promise<Response> {
  const { data: row } = await db.from("assistant_settings").select("*").eq("owner_id", owner).maybeSingle();
  const settings = normalizeSettings(row);
  // Il server ricontrolla consenso e accensione: il client non basta.
  if (!settings.enabled || !settings.consented_at || !settings.model) return json({ error: "not_enabled" });
  const key = await getKey(db, owner);
  if (!key) return json({ error: "no_key" });
  const messages = cleanMessages(rawMessages);
  if (messages.length === 0) return json({ error: "richiesta non valida" }, 400);

  const res = await openai(key, "/responses", {
    method: "POST",
    body: JSON.stringify({
      model: settings.model,
      instructions: buildInstructions({ tone: settings.tone, sections: settings.sections }),
      input: messages.map((m) => ({ role: m.role, content: m.content })),
      store: false,
    }),
  });
  if (res.status === 401 || res.status === 403) return json({ error: "invalid_key" });
  if (res.status === 429) return json({ error: "rate_limited" });
  if (!res.ok) return json({ error: "upstream" });
  const text = extractText(await res.json());
  if (!text) return json({ error: "upstream" });
  return json({ text });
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

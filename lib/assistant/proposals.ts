// Proposte del dot (incremento 57): il modello non scrive mai. Chiama uno strumento `propose_*`, il server controlla gli
// argomenti con gli stessi parser di D75 e restituisce una proposta; è l'app a salvarla, con le sue funzioni di scrittura
// e il suo Annulla, dopo la conferma di chi la usa (oppure subito, se per quella sezione ha scelto «Subito, con Annulla»).
import {
  isLocalDate,
  plausible,
  text,
  addedMessage,
  eventMessage,
  parseEventInput,
  parseTaskInput,
  planShopping,
  planWishlist,
  taskMessage,
  type EventRowInput,
  type ShoppingRowInput,
  type TaskRow,
  type WishlistRowInput,
} from "../chatgpt/actions";
import type { WriteMode } from "./sections";

export type ProposalKind = "task" | "event" | "shopping" | "wishlist" | "meal" | "movie" | "outfit";

export const MEAL_SLOTS = ["breakfast", "lunch", "snack", "dinner"] as const;
export type ProposalMealSlot = (typeof MEAL_SLOTS)[number];
export const MEAL_SLOT_LABEL: Record<ProposalMealSlot, string> = { breakfast: "colazione", lunch: "pranzo", snack: "merenda", dinner: "cena" };

export type MealRowInput = { name: string; date: string; slot: ProposalMealSlot; prep_mode: "ready" | "to_prep" };
export type MovieRowInput = { title: string; year: number | null };
/** `title` serve alla scheda; `item_ids` sono capi del Guardaroba già controllati dal server. */
export type OutfitRowInput = { title: string; date: string; label: string | null; item_ids: string[] };

type Rows = { kind: "task"; rows: [TaskRow] } | { kind: "event"; rows: [EventRowInput] } | { kind: "shopping"; rows: ShoppingRowInput[] } | { kind: "wishlist"; rows: WishlistRowInput[] } | { kind: "meal"; rows: [MealRowInput] } | { kind: "movie"; rows: [MovieRowInput] } | { kind: "outfit"; rows: [OutfitRowInput] };

export type Proposal = Rows & {
  id: string;
  mode: WriteMode;
  /** Frase per la scheda: «Aggiungo …». */
  summary: string;
  /** Cosa c'è già e non si aggiunge di nuovo (Spesa e Wishlist). */
  already: string[];
};

export type ProposalContext = {
  id: string;
  mode: WriteMode;
  today: string;
  tz: string;
  /** Articoli già in Spesa (da comprare) e prodotti già desiderati: per non duplicarli. */
  openShopping: { name: string }[];
  wantedWishlist: { name: string; brand: string | null }[];
  /** Pasti già pianificati, film già in lista e capi del Guardaroba (non eliminati): per i controlli dei pasti, dei film e degli outfit. */
  existingMeals?: { date: string; slot: string }[];
  existingMovies?: { title: string; year: number | null }[];
  wardrobe?: { id: string; name: string | null; category: string }[];
};

export type ProposalResult = { ok: true; proposal: Proposal | null; message: string } | { ok: false; error: string };

export const WRITE_TOOLS = {
  propose_task: "task",
  propose_event: "event",
  propose_shopping: "shopping",
  propose_wishlist: "wishlist",
  propose_meal: "meal",
  propose_movie: "movie",
  propose_outfit: "outfit",
} as const satisfies Record<string, ProposalKind>;
export type WriteToolName = keyof typeof WRITE_TOOLS;

export function isWriteTool(name: string): name is WriteToolName {
  return Object.prototype.hasOwnProperty.call(WRITE_TOOLS, name);
}

/** Controlla gli argomenti di uno strumento di scrittura e ne fa una proposta. Senza nulla da aggiungere, `proposal` è null. */
export function planProposal(tool: WriteToolName, args: unknown, ctx: ProposalContext): ProposalResult {
  const base = { id: ctx.id, mode: ctx.mode };
  const body = (args && typeof args === "object" && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
  switch (WRITE_TOOLS[tool]) {
    case "meal": {
      const name = text(body.name, 200);
      if (!name) return bad("Manca il nome del piatto.");
      if (!isLocalDate(body.date)) return bad("Serve la data del pasto, nel formato AAAA-MM-GG.");
      if (!plausible(body.date, ctx.today) || body.date < ctx.today) return bad(`La data ${body.date} non va bene: i pasti si pianificano da oggi (${ctx.today}) in avanti.`);
      const slot = MEAL_SLOTS.find((s) => s === body.slot);
      if (!slot) return bad("Il momento deve essere breakfast, lunch, snack o dinner.");
      const taken = ctx.existingMeals?.find((m) => m.date === body.date && m.slot === slot);
      if (taken) return bad(`Per ${MEAL_SLOT_LABEL[slot]} del ${body.date} c'è già un pasto: non si sovrascrive.`);
      const prep_mode = body.prep_mode === "to_prep" ? "to_prep" : "ready";
      const summary = `Aggiungo ai Pasti, ${MEAL_SLOT_LABEL[slot]} del ${body.date}: ${name}${prep_mode === "to_prep" ? " (da preparare)" : ""}.`;
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "meal", rows: [{ name, date: body.date, slot, prep_mode }], summary, already: [] } };
    }
    case "movie": {
      const title = text(body.title, 200);
      if (!title) return bad("Manca il titolo del film.");
      const year = Number.isInteger(body.year) && (body.year as number) >= 1870 && (body.year as number) <= 2200 ? (body.year as number) : null;
      const norm = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      const dup = ctx.existingMovies?.some((m) => norm(m.title) === norm(title) && (m.year === null || year === null || m.year === year));
      if (dup) return { ok: true, proposal: null, message: `«${title}» è già nei Film: non si aggiunge di nuovo.` };
      const summary = `Aggiungo ai Film da vedere: «${title}»${year ? ` (${year})` : ""}.`;
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "movie", rows: [{ title, year }], summary, already: [] } };
    }
    case "outfit": {
      if (!isLocalDate(body.date)) return bad("Serve la data, nel formato AAAA-MM-GG.");
      if (!plausible(body.date, ctx.today) || body.date < ctx.today) return bad(`La data ${body.date} non va bene: gli outfit si pianificano da oggi (${ctx.today}) in avanti.`);
      const ids = Array.isArray(body.item_ids) ? [...new Set(body.item_ids.filter((i): i is string => typeof i === "string"))] : [];
      if (ids.length === 0 || ids.length > 12) return bad("Servono da 1 a 12 capi, con gli id letti da get_wardrobe.");
      const known = new Map((ctx.wardrobe ?? []).map((w) => [w.id, w]));
      const missing = ids.filter((i) => !known.has(i));
      if (missing.length > 0) return bad("Alcuni id non sono capi del Guardaroba: usa solo gli id letti da get_wardrobe.");
      const label = text(body.label, 120);
      const names = ids.map((i) => known.get(i)?.name || known.get(i)?.category || "capo");
      const summary = `Pianifico per il ${body.date}${label ? ` («${label}»)` : ""} l'outfit: ${join(names)}.`;
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "outfit", rows: [{ title: label ?? "Outfit", date: body.date, label, item_ids: ids }], summary, already: [] } };
    }
    case "task": {
      const r = parseTaskInput(args, ctx.today);
      if (!r.ok) return r;
      const summary = taskMessage(r.value, ctx.today).replace(/ aggiunta/, "");
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "task", rows: [r.value], summary: `Aggiungo ${lower(summary)}`, already: [] } };
    }
    case "event": {
      const r = parseEventInput(args, ctx.today, ctx.tz);
      if (!r.ok) return r;
      const date = (args as { date: string }).date;
      const start = r.value.all_day ? null : ((args as { start_time?: string }).start_time ?? null);
      const summary = eventMessage(r.value, date, start).replace(/ aggiunto/, "");
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "event", rows: [r.value], summary: `Aggiungo ${lower(summary)}`, already: [] } };
    }
    case "shopping": {
      const r = planShopping(args, ctx.openShopping);
      if (!r.ok) return r;
      const { create, already } = r.value;
      if (create.length === 0) return { ok: true, proposal: null, message: addedMessage("Spesa", [], already) };
      const names = create.map((i) => (i.quantity ? `${i.name} (${i.quantity})` : i.name));
      const summary = `Aggiungo alla Spesa: ${join(names)}.`;
      return { ok: true, message: `Proposta pronta: ${summary} ${already.length ? addedMessage("Spesa", [], already) : ""}`.trim(), proposal: { ...base, kind: "shopping", rows: create, summary, already } };
    }
    case "wishlist": {
      const r = planWishlist(args, ctx.wantedWishlist);
      if (!r.ok) return r;
      const { create, already } = r.value;
      if (create.length === 0) return { ok: true, proposal: null, message: addedMessage("Wishlist", [], already) };
      const summary = `Aggiungo alla Wishlist: ${join(create.map((w) => (w.brand ? `${w.name} (${w.brand})` : w.name)))}.`;
      return { ok: true, message: `Proposta pronta: ${summary} ${already.length ? addedMessage("Wishlist", [], already) : ""}`.trim(), proposal: { ...base, kind: "wishlist", rows: create, summary, already } };
    }
  }
}

function bad(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

function lower(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function join(list: string[]): string {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} e ${list[list.length - 1]}`;
}

/** Sistema le proposte in arrivo dal server: scarta ciò che non ha la forma attesa. */
export function parseProposals(raw: unknown): Proposal[] {
  if (!Array.isArray(raw)) return [];
  const kinds: ProposalKind[] = ["task", "event", "shopping", "wishlist", "meal", "movie", "outfit"];
  const out: Proposal[] = [];
  for (const p of raw) {
    const o = p as Partial<Proposal> | null;
    if (!o || typeof o.id !== "string" || !kinds.includes(o.kind as ProposalKind) || !Array.isArray(o.rows) || o.rows.length === 0) continue;
    if (typeof o.summary !== "string") continue;
    if (o.rows.some((r) => !r || typeof r !== "object" || typeof (r as { name?: unknown; title?: unknown }).name !== "string" && typeof (r as { title?: unknown }).title !== "string")) continue;
    out.push({ ...(o as Proposal), mode: o.mode === "direct" ? "direct" : "confirm", already: Array.isArray(o.already) ? o.already.filter((a): a is string => typeof a === "string") : [] });
  }
  return out;
}

export type ProposalStatus = "pending" | "applied" | "declined" | "undone" | "failed";

/** Come ricordare al modello l'esito di una proposta, nel messaggio che la conteneva (la conversazione non è salvata altrove). */
export function outcomeNote(summary: string, status: ProposalStatus): string {
  switch (status) {
    case "applied":
      return `[Esito: salvato. ${summary}]`;
    case "declined":
      return `[Esito: chi usa l'app ha detto di no. Non riproporlo. ${summary}]`;
    case "undone":
      return `[Esito: aggiunto e poi annullato. ${summary}]`;
    case "failed":
      return `[Esito: non sono riuscito a salvare. ${summary}]`;
    case "pending":
      return `[Esito: in attesa di conferma. ${summary}]`;
  }
}

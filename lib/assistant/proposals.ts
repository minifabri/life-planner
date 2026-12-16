// Proposte del dot (incremento 57): il modello non scrive mai. Chiama uno strumento `propose_*`, il server controlla gli
// argomenti con gli stessi parser di D75 e restituisce una proposta; è l'app a salvarla, con le sue funzioni di scrittura
// e il suo Annulla, dopo la conferma di chi la usa (oppure subito, se per quella sezione ha scelto «Subito, con Annulla»).
import {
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

export type ProposalKind = "task" | "event" | "shopping" | "wishlist";

type Rows = { kind: "task"; rows: [TaskRow] } | { kind: "event"; rows: [EventRowInput] } | { kind: "shopping"; rows: ShoppingRowInput[] } | { kind: "wishlist"; rows: WishlistRowInput[] };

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
};

export type ProposalResult = { ok: true; proposal: Proposal | null; message: string } | { ok: false; error: string };

export const WRITE_TOOLS = {
  propose_task: "task",
  propose_event: "event",
  propose_shopping: "shopping",
  propose_wishlist: "wishlist",
} as const satisfies Record<string, ProposalKind>;
export type WriteToolName = keyof typeof WRITE_TOOLS;

export function isWriteTool(name: string): name is WriteToolName {
  return Object.prototype.hasOwnProperty.call(WRITE_TOOLS, name);
}

/** Controlla gli argomenti di uno strumento di scrittura e ne fa una proposta. Senza nulla da aggiungere, `proposal` è null. */
export function planProposal(tool: WriteToolName, args: unknown, ctx: ProposalContext): ProposalResult {
  const base = { id: ctx.id, mode: ctx.mode };
  switch (WRITE_TOOLS[tool]) {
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
  const kinds: ProposalKind[] = ["task", "event", "shopping", "wishlist"];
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

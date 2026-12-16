// Strumenti che il dot può chiamare (Responses API, function calling), in sola lettura (incremento 56).
// Quali ci sono dipende dai permessi per sezione: senza «Legge» una sezione non entra mai nei dati dati al modello.
import { sectionLabel, type AssistantSectionId, type SectionsConfig } from "./sections";

export type ToolName = "get_agenda" | "get_lists";

export type ToolDef = {
  type: "function";
  name: ToolName;
  description: string;
  parameters: Record<string, unknown>;
};

/** Le quattro sezioni di cui il dot sa già leggere i dati. */
export const READABLE_NOW = ["tasks", "events", "shopping", "wishlist"] as const satisfies readonly AssistantSectionId[];
export type ReadableId = (typeof READABLE_NOW)[number];

export function readableNow(cfg: SectionsConfig): ReadableId[] {
  return READABLE_NOW.filter((id) => cfg[id].read);
}

export const MAX_TOOL_ROUNDS = 4;
const MAX_OUTPUT_CHARS = 24_000;

const DATE = { type: "string", description: "Data nel formato AAAA-MM-GG." };

/** Gli strumenti consentiti: l'agenda serve se si può leggere almeno una tra Attività ed Eventi; le liste, una tra Spesa e Acquisti. */
export function toolsFor(cfg: SectionsConfig): ToolDef[] {
  const can = new Set(readableNow(cfg));
  const tools: ToolDef[] = [];
  if (can.has("tasks") || can.has("events")) {
    tools.push({
      type: "function",
      name: "get_agenda",
      description:
        "Legge l'agenda di chi usa l'app, giorno per giorno: eventi e attività del periodo, più le attività rimaste indietro e quelle da fare entro una scadenza. Di base da oggi per 7 giorni, al massimo 31. Restituisce anche la data di oggi, per calcolare «domani» o «venerdì».",
      parameters: {
        type: "object",
        properties: { from: { ...DATE, description: "Primo giorno (di base oggi)." }, to: { ...DATE, description: "Ultimo giorno (di base 6 giorni dopo from)." } },
        additionalProperties: false,
      },
    });
  }
  if (can.has("shopping") || can.has("wishlist")) {
    tools.push({
      type: "function",
      name: "get_lists",
      description: "Legge la Spesa (articoli ancora da comprare) e la Wishlist (prodotti desiderati, dal più al meno voluto).",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    });
  }
  return tools;
}

/** Etichette delle sezioni che un risultato non include perché non consentite: il modello deve saperlo, non dedurre che siano vuote. */
export function omittedLabels(cfg: SectionsConfig, ids: readonly ReadableId[]): string[] {
  return ids.filter((id) => !cfg[id].read).map(sectionLabel);
}

/** Aggiunge al risultato di uno strumento l'avviso sulle sezioni non consentite. */
export function withOmitted<T extends object>(value: T, omitted: string[]): T & { non_consentito?: string } {
  if (omitted.length === 0) return value;
  return { ...value, non_consentito: `Chi usa l'app non ti ha dato accesso a: ${omitted.join(", ")}. Non è che siano vuote: non puoi vederle.` };
}

export type ToolCall = { call_id: string; name: string; arguments: string };

/** Le chiamate agli strumenti nella risposta del modello. */
export function extractToolCalls(response: unknown): ToolCall[] {
  const output = (response as { output?: unknown })?.output;
  if (!Array.isArray(output)) return [];
  const calls: ToolCall[] = [];
  for (const item of output) {
    const o = item as { type?: unknown; call_id?: unknown; name?: unknown; arguments?: unknown };
    if (o.type !== "function_call" || typeof o.call_id !== "string" || typeof o.name !== "string") continue;
    calls.push({ call_id: o.call_id, name: o.name, arguments: typeof o.arguments === "string" ? o.arguments : "{}" });
  }
  return calls;
}

/** Argomenti di una chiamata: oggetto, mai un errore. */
export function parseToolArgs(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Risultato di uno strumento come testo, con un tetto di lunghezza. */
export function toolOutput(value: unknown): string {
  const text = JSON.stringify(value);
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return JSON.stringify({ error: "Il risultato è troppo lungo: chiedi un periodo più breve." });
}

/**
 * L'input del giro successivo: la conversazione, le chiamate del modello e i loro risultati.
 * Senza `store` le chiamate si rimandano senza id e il ragionamento interno non si rimanda.
 */
export function followUpInput(input: unknown[], calls: ToolCall[], outputs: string[]): unknown[] {
  return [
    ...input,
    ...calls.map((c) => ({ type: "function_call", call_id: c.call_id, name: c.name, arguments: c.arguments })),
    ...calls.map((c, i) => ({ type: "function_call_output", call_id: c.call_id, output: outputs[i] ?? "{}" })),
  ];
}

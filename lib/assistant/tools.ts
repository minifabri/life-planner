// Strumenti che il dot può chiamare (Responses API, function calling), in sola lettura (incremento 56).
// Quali ci sono dipende dai permessi per sezione: senza «Legge» una sezione non entra mai nei dati dati al modello.
import { WRITE_TOOLS, type WriteToolName } from "./proposals";
import { sectionLabel, type AssistantSectionId, type SectionsConfig } from "./sections";

export type ToolName = "get_agenda" | "get_lists" | "get_meals" | "get_movies" | "get_wardrobe" | WriteToolName;

export type ToolDef = {
  type: "function";
  name: ToolName;
  description: string;
  parameters: Record<string, unknown>;
};

/** Le sezioni di cui il dot sa già leggere i dati. */
export const READABLE_NOW = ["tasks", "events", "shopping", "wishlist", "meals", "movies", "wardrobe"] as const satisfies readonly AssistantSectionId[];
export type ReadableId = (typeof READABLE_NOW)[number];

export function readableNow(cfg: SectionsConfig): ReadableId[] {
  return READABLE_NOW.filter((id) => cfg[id].read);
}

/** Sezione che un permesso di modifica sblocca per ogni strumento di scrittura. */
export const WRITE_SECTION = { propose_task: "tasks", propose_event: "events", propose_shopping: "shopping", propose_wishlist: "wishlist", propose_meal: "meals", propose_movie: "movies", propose_outfit: "wardrobe" } as const satisfies Record<WriteToolName, ReadableId>;

export function writableNow(cfg: SectionsConfig): ReadableId[] {
  return READABLE_NOW.filter((id) => cfg[id].write);
}

export const MAX_TOOL_ROUNDS = 4;
const MAX_OUTPUT_CHARS = 24_000;

const DATE = { type: "string", description: "Data nel formato AAAA-MM-GG." };
const TIME = { type: "string", description: "Ora locale HH:mm." };
const ATTENTION = { type: "string", enum: ["low", "medium", "high"], description: "low (normale), medium (notifica), high (importante). Di base low." };
const PROPOSE = "Prepara una proposta: non salva nulla da sola. L'app mostra una scheda e chi la usa conferma (oppure, se ha scelto così, l'app salva subito con Annulla). ";

const WRITE_DEFS: Record<WriteToolName, ToolDef> = {
  propose_task: {
    type: "function",
    name: "propose_task",
    description: PROPOSE + "Un'attività. Con solo due_date è «da fare entro»; senza date è per oggi.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, notes: { type: "string" }, date: DATE, due_date: DATE, time: TIME, duration_min: { type: "integer", description: "Minuti, da 1 a 1440." }, attention: ATTENTION, remind: { type: "boolean", description: "Con notifica all'ora indicata." } },
      required: ["title"],
      additionalProperties: false,
    },
  },
  propose_event: {
    type: "function",
    name: "propose_event",
    description: PROPOSE + "Un evento del calendario. Senza start_time è di tutto il giorno.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, date: DATE, end_date: DATE, start_time: TIME, end_time: TIME, location: { type: "string" }, notes: { type: "string" }, attention: ATTENTION },
      required: ["title", "date"],
      additionalProperties: false,
    },
  },
  propose_shopping: {
    type: "function",
    name: "propose_shopping",
    description: PROPOSE + "Articoli da aggiungere alla Spesa, al massimo 50; ciò che è già in lista non si ripete. Cibo sempre vegano se lo scegli tu.",
    parameters: {
      type: "object",
      properties: { items: { type: "array", items: { type: "string", description: "Per esempio «2 latte di avena»." }, minItems: 1, maxItems: 50 } },
      required: ["items"],
      additionalProperties: false,
    },
  },
  propose_meal: {
    type: "function",
    name: "propose_meal",
    description: PROPOSE + "Un pasto nel planner dei Pasti, da oggi in avanti. Sempre vegano: niente carne, pesce, uova, latticini o miele. Un momento già occupato non si sovrascrive.",
    parameters: {
      type: "object",
      properties: { name: { type: "string", description: "Il piatto." }, date: DATE, slot: { type: "string", enum: ["breakfast", "lunch", "snack", "dinner"] }, prep_mode: { type: "string", enum: ["ready", "to_prep"], description: "ready (pronto) o to_prep (da preparare, con promemoria). Di base ready." } },
      required: ["name", "date", "slot"],
      additionalProperties: false,
    },
  },
  propose_movie: {
    type: "function",
    name: "propose_movie",
    description: PROPOSE + "Un film da aggiungere ai Film da vedere. Usa titolo e anno veri: se non sei sicuro del film, chiedi.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, year: { type: "integer" } },
      required: ["title"],
      additionalProperties: false,
    },
  },
  propose_outfit: {
    type: "function",
    name: "propose_outfit",
    description: PROPOSE + "Un outfit pianificato per un giorno, fatto solo con capi del Guardaroba: gli id si leggono con get_wardrobe, mai inventati.",
    parameters: {
      type: "object",
      properties: { date: DATE, item_ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 12 }, label: { type: "string", description: "Occasione, per esempio «Cena fuori»." } },
      required: ["date", "item_ids"],
      additionalProperties: false,
    },
  },
  propose_wishlist: {
    type: "function",
    name: "propose_wishlist",
    description: PROPOSE + "Prodotti da salvare nella Wishlist, al massimo 30.",
    parameters: {
      type: "object",
      properties: {
        items: {
          type: "array",
          minItems: 1,
          maxItems: 30,
          items: {
            type: "object",
            properties: { name: { type: "string" }, brand: { type: "string" }, category: { type: "string" }, price: { type: ["number", "string"], description: "Euro, oppure testo come «~25 €»." }, url: { type: "string" }, notes: { type: "string" }, interest: { type: "integer", enum: [1, 2, 3] } },
            required: ["name"],
            additionalProperties: false,
          },
        },
      },
      required: ["items"],
      additionalProperties: false,
    },
  },
};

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
  if (can.has("meals")) {
    tools.push({
      type: "function",
      name: "get_meals",
      description: "Legge i pasti pianificati (momento, piatto, se pronto o da preparare, se già preparato). Di base da oggi per 7 giorni, al massimo 14.",
      parameters: { type: "object", properties: { from: { ...DATE, description: "Primo giorno (di base oggi)." }, to: { ...DATE, description: "Ultimo giorno (di base 6 giorni dopo from)." } }, additionalProperties: false },
    });
  }
  if (can.has("movies")) {
    tools.push({
      type: "function",
      name: "get_movies",
      description: "Legge i Film: quelli da vedere e gli ultimi visti, con voto e cosa è piaciuto.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    });
  }
  if (can.has("wardrobe")) {
    tools.push({
      type: "function",
      name: "get_wardrobe",
      description: "Legge il Guardaroba in testo (nessuna foto): capi con id, categoria, colori, stagioni, stato, e gli outfit salvati e pianificati. Gli id servono per propose_outfit.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    });
  }
  // Di scrittura: solo dove si può modificare. Si propone, non si salva.
  for (const name of Object.keys(WRITE_TOOLS) as WriteToolName[]) {
    if (cfg[WRITE_SECTION[name]].write) tools.push(WRITE_DEFS[name]);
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

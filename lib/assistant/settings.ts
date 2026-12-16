import { normalizeSections, type SectionsConfig } from "./sections";

export type AssistantTone = "amichevole" | "sintetico" | "formale";
export type DotSide = "left" | "right";

/** Impostazioni dell'assistente di una persona (tabella `assistant_settings`). La chiave API non è qui: sta in Vault. */
export type AssistantSettings = {
  /** Il dot compare solo se il consenso è stato dato e l'assistente è acceso. */
  enabled: boolean;
  consented_at: string | null;
  /** Ultime cifre della chiave collegata, per riconoscerla; null se non c'è una chiave. */
  key_hint: string | null;
  model: string | null;
  sections: SectionsConfig;
  /** Include anche gli elementi segnati come riservati. */
  include_private: boolean;
  tone: AssistantTone;
  dot_side: DotSide;
  /** Suggerimenti proattivi (scadenze, giornate piene): riepilogo del giorno alla prima apertura del dot (incremento 58). */
  proactive: boolean;
};

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = {
  enabled: false,
  consented_at: null,
  key_hint: null,
  model: null,
  sections: normalizeSections(null),
  include_private: false,
  tone: "amichevole",
  dot_side: "right",
  proactive: false,
};

const TONES: AssistantTone[] = ["amichevole", "sintetico", "formale"];

/** Riga del database (o niente) → impostazioni complete. */
export function normalizeSettings(row: Record<string, unknown> | null | undefined): AssistantSettings {
  const d = DEFAULT_ASSISTANT_SETTINGS;
  if (!row) return { ...d, sections: normalizeSections(null) };
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    enabled: row.enabled === true,
    consented_at: str(row.consented_at),
    key_hint: str(row.key_hint),
    model: str(row.model),
    sections: normalizeSections(row.sections),
    include_private: row.include_private === true,
    tone: TONES.includes(row.tone as AssistantTone) ? (row.tone as AssistantTone) : d.tone,
    dot_side: row.dot_side === "left" ? "left" : "right",
    proactive: row.proactive === true,
  };
}

/** Il dot si vede solo con consenso, assistente acceso e una chiave collegata. */
export function dotAvailable(s: AssistantSettings): boolean {
  return s.enabled && !!s.consented_at && !!s.key_hint && !!s.model;
}

// Sezioni dell'app che l'assistente (il «dot») può leggere e modificare, con i permessi di ciascuna.
// Logica pura: è la stessa che il server usa per decidere cosa mostrare al modello (technical-design.md, 9.11).

export const ASSISTANT_SECTIONS = [
  { id: "tasks", label: "Attività", hint: "Scadenze, promemoria, cose da fare", sensitive: false },
  { id: "events", label: "Eventi e calendario", hint: "Eventi dell'app, di Google e dell'iPhone", sensitive: false },
  { id: "shopping", label: "Spesa", hint: "Articoli da comprare", sensitive: false },
  { id: "wishlist", label: "Acquisti", hint: "Wishlist e articoli desiderati", sensitive: false },
  { id: "meals", label: "Pasti", hint: "Piani e idee, sempre vegani", sensitive: false },
  { id: "movies", label: "Film", hint: "Da vedere, visti e voti", sensitive: false },
  { id: "wardrobe", label: "Guardaroba", hint: "Capi e outfit, solo testi", sensitive: false },
  { id: "medicines", label: "Medicine", hint: "Terapie e orari: dati di salute", sensitive: true },
  { id: "log", label: "Log", hint: "Diario e registrazioni personali", sensitive: true },
] as const;

export type AssistantSectionId = (typeof ASSISTANT_SECTIONS)[number]["id"];

/** `confirm`: il dot propone e tu confermi; `direct`: scrive subito e mostra Annulla (D70). */
export type WriteMode = "confirm" | "direct";

export type SectionAccess = { read: boolean; write: boolean; mode: WriteMode };
export type SectionsConfig = Record<AssistantSectionId, SectionAccess>;

const IDS = ASSISTANT_SECTIONS.map((s) => s.id) as AssistantSectionId[];

/**
 * Di base, con il consenso, il dot legge e modifica tutte le sezioni, con conferma.
 * Fanno eccezione le due che contengono dati di salute e personali: restano spente finché non le accendi tu.
 */
export function defaultSections(): SectionsConfig {
  const out = {} as SectionsConfig;
  for (const s of ASSISTANT_SECTIONS) out[s.id] = { read: !s.sensitive, write: !s.sensitive, mode: "confirm" };
  return out;
}

/** Legge ciò che sta nel database, qualunque forma abbia: ciò che manca torna al valore di base. */
export function normalizeSections(raw: unknown): SectionsConfig {
  const base = defaultSections();
  if (!raw || typeof raw !== "object") return base;
  const source = raw as Record<string, unknown>;
  for (const id of IDS) {
    const item = source[id];
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const read = typeof o.read === "boolean" ? o.read : base[id].read;
    // Non si modifica ciò che non si può leggere.
    const write = read && (typeof o.write === "boolean" ? o.write : base[id].write);
    base[id] = { read, write, mode: o.mode === "direct" ? "direct" : "confirm" };
  }
  return base;
}

/** Cambia un permesso mantenendo coerenza: spegnere la lettura spegne anche la modifica. */
export function setAccess(cfg: SectionsConfig, id: AssistantSectionId, patch: Partial<SectionAccess>): SectionsConfig {
  const next = { ...cfg[id], ...patch };
  if (patch.write === true) next.read = true;
  else if (!next.read) next.write = false;
  return { ...cfg, [id]: next };
}

/** Accende o spegne lettura e modifica di tutte le sezioni (le due sensibili comprese, solo se lo chiedi). */
export function setAll(cfg: SectionsConfig, on: boolean): SectionsConfig {
  const out = {} as SectionsConfig;
  for (const id of IDS) out[id] = { ...cfg[id], read: on, write: on };
  return out;
}

export function sectionsWith(cfg: SectionsConfig, kind: "read" | "write"): AssistantSectionId[] {
  return IDS.filter((id) => cfg[id][kind]);
}

export function sectionLabel(id: AssistantSectionId): string {
  return ASSISTANT_SECTIONS.find((s) => s.id === id)!.label;
}

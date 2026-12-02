import type { Attention, AppliedOverride, EventOverride, EventRow, OverrideField } from "../supabase/types";

/**
 * Modifiche locali agli eventi di altri calendari (D78). La sync riscrive Google e iCloud: la modifica sta in una riga
 * a parte (`event_overrides`) e si applica in lettura, sullo stesso id dell'evento. L'originale non si tocca mai.
 */

export type OverridableFields = Pick<EventRow, "title" | "notes" | "location" | "start_at" | "end_at" | "area_id" | "attention">;

/** Solo gli eventi di Google e iCloud, e non quelli condivisi da altri: le lezioni di imayoga e gli eventi dell'app hanno la loro strada. */
export function canOverride(event: Pick<EventRow, "source" | "foreign">): boolean {
  return (event.source === "gcal" || event.source === "icloud") && !event.foreign;
}

/** L'orario si cambia solo per un evento singolo con orario: per una serie o un evento di tutto il giorno vale il resto. */
export function canOverrideTime(event: Pick<EventRow, "rrule" | "all_day" | "start_at">): boolean {
  return !event.rrule && !event.all_day && !!event.start_at;
}

/** L'impronta dell'evento originale: cambia quando la fonte lo riscrive. */
export function sourceEtag(event: Pick<EventRow, "gcal_etag" | "icloud_etag">): string | null {
  return event.gcal_etag ?? event.icloud_etag ?? null;
}

function fieldsOf(event: OverridableFields): OverridableFields {
  return {
    title: event.title,
    notes: event.notes,
    location: event.location,
    start_at: event.start_at,
    end_at: event.end_at,
    area_id: event.area_id,
    attention: event.attention,
  };
}

/** Gli eventi con le modifiche locali applicate; l'originale resta in `override.original`. */
export function applyOverrides<T extends EventRow>(events: T[], overrides: EventOverride[]): T[] {
  if (overrides.length === 0) return events;
  const byEvent = new Map(overrides.map((o) => [o.event_id, o]));
  return events.map((event) => {
    const o = byEvent.get(event.id);
    if (!o || !canOverride(event) || o.changed.length === 0) return event;
    const has = (f: OverrideField) => o.changed.includes(f);
    const withTime = has("time") && canOverrideTime(event) && !!o.start_at;
    const etag = sourceEtag(event);
    const applied: AppliedOverride = {
      changed: o.changed.filter((f) => f !== "time" || withTime),
      original: fieldsOf(event),
      stale: !!o.base_etag && !!etag && o.base_etag !== etag,
    };
    return {
      ...event,
      title: has("title") && o.title ? o.title : event.title,
      notes: has("notes") ? o.notes || null : event.notes,
      location: has("location") ? o.location || null : event.location,
      start_at: withTime ? o.start_at : event.start_at,
      end_at: withTime ? o.end_at : event.end_at,
      area_id: has("area") ? o.area_id : event.area_id,
      attention: has("attention") && o.attention ? o.attention : event.attention,
      override: applied,
      // L'ultima modifica è la più recente tra l'evento e la modifica locale.
      updated_at: o.updated_at && o.updated_at > event.updated_at ? o.updated_at : event.updated_at,
    };
  });
}

export type OverrideEdits = {
  title: string;
  notes: string;
  location: string;
  start_at: string | null;
  end_at: string | null;
  area_id: string | null;
  attention: Attention;
};

/** Cosa salvare: i campi che differiscono dall'originale. `null` se non resta nessuna differenza (si toglie la modifica). */
export function overrideRow(
  original: OverridableFields,
  edits: OverrideEdits,
  timeEditable: boolean,
): Omit<EventOverride, "id" | "event_id" | "base_etag"> | null {
  const changed: OverrideField[] = [];
  const title = edits.title.trim();
  const notes = edits.notes.trim();
  const location = edits.location.trim();
  if (title && title !== original.title) changed.push("title");
  if (notes !== (original.notes ?? "").trim()) changed.push("notes");
  if (location !== (original.location ?? "").trim()) changed.push("location");
  if (timeEditable && edits.start_at && (edits.start_at !== original.start_at || (edits.end_at ?? null) !== (original.end_at ?? null))) changed.push("time");
  if (edits.area_id !== original.area_id) changed.push("area");
  if (edits.attention !== original.attention) changed.push("attention");
  if (changed.length === 0) return null;
  return {
    changed,
    title: changed.includes("title") ? title : null,
    notes: changed.includes("notes") ? notes : null,
    location: changed.includes("location") ? location : null,
    start_at: changed.includes("time") ? edits.start_at : null,
    end_at: changed.includes("time") ? edits.end_at : null,
    area_id: changed.includes("area") ? edits.area_id : null,
    attention: changed.includes("attention") ? edits.attention : null,
  };
}

/** Riga di testo per "Modificato nell'app: orario, descrizione". */
export const FIELD_LABEL: Record<OverrideField, string> = {
  title: "titolo",
  notes: "descrizione",
  location: "luogo",
  time: "orario",
  area: "area",
  attention: "attenzione",
};

/** I valori attuali di un evento (già con la modifica applicata) nella forma che si salva. */
function editsOf(event: EventRow): OverrideEdits {
  return {
    title: event.title,
    notes: event.notes ?? "",
    location: event.location ?? "",
    start_at: event.start_at,
    end_at: event.end_at,
    area_id: event.area_id,
    attention: event.attention,
  };
}

/** La modifica com'è ora, per rimetterla con Annulla; `null` se l'evento non ha modifiche. */
export function currentOverrideRow(event: EventRow): ReturnType<typeof overrideRow> {
  return event.override ? overrideRow(event.override.original, editsOf(event), canOverrideTime(event)) : null;
}

/** La modifica da salvare quando si sposta o si ridimensiona un evento esterno: cambiano solo inizio e fine. */
export function retimedOverrideRow(event: EventRow, startAt: string, endAt: string | null): ReturnType<typeof overrideRow> {
  const original = event.override?.original ?? editsOf(event);
  return overrideRow(original, { ...editsOf(event), start_at: startAt, end_at: endAt }, canOverrideTime(event));
}

/**
 * Gli eventi si leggono per la data originale: uno spostato dalla modifica locale (D78) in una finestra che non tocca
 * la sua data originale non verrebbe letto. Questi sono gli id da aggiungere: la modifica porta l'inizio dentro
 * [from, until) e l'evento non c'è già.
 */
export function overrideIdsMovedInto(overrides: EventOverride[], have: Set<string>, from: string | Date, until: string | Date): string[] {
  const [start, end] = [new Date(from).getTime(), new Date(until).getTime()];
  return overrides
    .filter((o) => {
      if (have.has(o.event_id) || !o.changed.includes("time") || !o.start_at) return false;
      const at = new Date(o.start_at).getTime();
      return at >= start && at < end;
    })
    .map((o) => o.event_id);
}

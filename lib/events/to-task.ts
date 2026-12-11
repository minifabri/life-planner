import { addDays, localTimeString, type LocalDate } from "../dates/local";
import { localDateString } from "../dates/today";
import { parseRRule, toRRule } from "../recurrence/rule";
import type { Attention, EventRow } from "../supabase/types";

/** L'occorrenza che si sta modificando: di una serie conta il giorno toccato. */
export type ConvertOccurrence = {
  event: EventRow;
  start: Date | null;
  end: Date | null;
  originalStart: Date;
};

/** I campi della nuova attività (gli stessi di `TaskInput` in lib/data/api.ts). */
export type TaskFromEvent = {
  title: string;
  notes: string | null;
  date: LocalDate;
  time: string | null;
  duration_min: number | null;
  due_date: null;
  window_start: null;
  attention: Attention;
  area_id: string | null;
  remind: boolean;
  is_private: boolean;
};

export type EventToTaskPlan = {
  task: TaskFromEvent;
  /** Una serie diventa un'attività ricorrente con la stessa regola, da questo giorno in poi. */
  repeat: { kind: "none" } | { kind: "fixed"; rrule: string; until: LocalDate | null };
  /** Cosa succede all'evento: si elimina, oppure la serie finisce il giorno prima (i giorni passati restano). */
  eventPatch: Partial<Pick<EventRow, "deleted_at" | "rrule">>;
};

/**
 * Si trasforma in attività solo un evento nato nell'app (quelli di Google o dell'iPhone si cambiano lì),
 * che non sia un compleanno. Di una serie serve una regola che l'app sa ripetere; una riservata non si ripete.
 */
export function canConvertEventToTask(event: Pick<EventRow, "source" | "kind" | "rrule" | "is_private">): boolean {
  if (event.source !== "app" || event.kind === "birthday") return false;
  if (!event.rrule) return true;
  return !event.is_private && !!parseRRule(event.rrule);
}

/**
 * Un evento di Google o dell'iPhone (non condiviso da altri) diventa un'attività e si nasconde nell'app (D84).
 * Di una serie si trasforma solo l'occorrenza aperta, che quindi serve.
 */
export function canConvertExternalToTask(event: Pick<EventRow, "source" | "rrule" | "foreign">, hasOccurrence: boolean): boolean {
  return (event.source === "gcal" || event.source === "icloud") && !event.foreign && (!event.rrule || hasOccurrence);
}

/** Il piano per un evento esterno: sempre un'attività singola, nel giorno e all'ora in cui si vede l'occorrenza. */
export function planExternalToTask(occurrence: ConvertOccurrence, remind: boolean, now: Date): EventToTaskPlan {
  return planEventToTask({ ...occurrence, event: { ...occurrence.event, rrule: null } }, remind, now);
}

/**
 * Il piano per trasformare un evento (o una serie, da questa occorrenza in poi) in un'attività.
 * `remind` la segna come promemoria: notifica all'orario, o al mattino se l'evento è di tutto il giorno.
 */
export function planEventToTask(occurrence: ConvertOccurrence, remind: boolean, now: Date): EventToTaskPlan {
  const { event } = occurrence;
  const rule = event.rrule ? parseRRule(event.rrule) : null;
  // Di una serie conta il posto dell'occorrenza nella serie (non dove è stata spostata): da lì si ripete l'attività.
  const start = event.all_day ? null : rule ? occurrence.originalStart : (occurrence.start ?? occurrence.originalStart);
  const date = localDateString(start ?? occurrence.originalStart, event.tz);
  const eventMinutes = event.start_at && event.end_at ? Math.round((Date.parse(event.end_at) - Date.parse(event.start_at)) / 60_000) : null;
  const shownMinutes = occurrence.start && occurrence.end ? Math.round((occurrence.end.getTime() - occurrence.start.getTime()) / 60_000) : null;
  const minutes = event.all_day ? null : rule ? eventMinutes : (shownMinutes ?? eventMinutes);

  const task: TaskFromEvent = {
    title: event.title,
    notes: [event.notes, event.location].filter(Boolean).join("\n") || null,
    date,
    time: start ? localTimeString(start, event.tz) : null,
    duration_min: minutes && minutes > 0 ? minutes : null,
    due_date: null,
    window_start: null,
    attention: event.attention,
    area_id: event.area_id,
    remind,
    is_private: event.is_private,
  };

  if (!rule) return { task, repeat: { kind: "none" }, eventPatch: { deleted_at: now.toISOString() } };

  const seriesStart = event.all_day ? event.start_date : event.start_at ? localDateString(new Date(event.start_at), event.tz) : null;
  const repeat = { kind: "fixed" as const, rrule: toRRule({ ...rule, until: undefined }), until: rule.until ?? null };
  const fromFirst = !seriesStart || date <= seriesStart;
  return {
    task,
    repeat,
    eventPatch: fromFirst ? { deleted_at: now.toISOString() } : { rrule: toRRule({ ...rule, until: addDays(date, -1) }) },
  };
}

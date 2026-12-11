import { addDays, startOfLocalDay, type LocalDate } from "../dates/local";
import { localDateString } from "../dates/today";
import { withoutIcloudDuplicates } from "../events/duplicates";
import type { EventToTaskPlan } from "../events/to-task";
import { applyOverrides, mergeOccurrenceOverrides, overrideIdsMovedInto, sourceEtag, touchedByOccurrences, type overrideRow } from "../events/overrides";
import { deterministicId, uuidv7 } from "../ids";
import { toEventInput, toExceptionInputs, toTaskInput, type ImportItem } from "../import/ics";
import { datesToMaterialize, nextAfterCompletion } from "../recurrence/expand";
import { reminderRemovedOps, reminderRestoredOps, reminderToggledOps } from "../meals/rules";
import { shoppingTaskRemovedOps, shoppingTaskRestoredOps, shoppingTaskToggledOps } from "../shopping/urgent";
import { getSupabase } from "../supabase/client";
import { commit, commitDirect, withPendingEvents, withPendingRecurrences, withPendingTasks } from "../sync/engine";
import { byId, type DayEvents, type Op, type Row, type Table } from "../sync/ops";
import { applyShares } from "../sharing/shares";
import { completePatch, reopenPatch } from "../tasks/actions";
import { queryClient } from "./query-client";
import { currentShares, currentUserId } from "./shares";
import type {
  Area,
  EventException,
  EventOverride,
  OccurrenceOverride,
  EventRow,
  List,
  LogCategory,
  Profile,
  Recurrence,
  RecurrenceTemplate,
  Task,
} from "../supabase/types";

function check<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

const PROFILE_COLUMNS =
  "owner_id, display_name, timezone, theme, evening_review_time, morning_overview_time, quiet_start, quiet_end, meal_prep_reminder_time, " +
  "notify_medium, notify_high, quiet_allow_high, notify_meal_prep, notify_morning, notify_evening, weather_city, weather_lat, weather_lon, tours_seen, " +
  "medicine_morning_time, medicine_evening_time, notify_medicines, week_start_hour, week_end_hour";

export async function fetchProfile(): Promise<Profile | null> {
  return check(await getSupabase().from("profiles").select(PROFILE_COLUMNS).maybeSingle());
}

export async function fetchAreas(): Promise<Area[]> {
  return check(await getSupabase().from("areas").select("*").is("archived_at", null).order("sort_order"));
}

/**
 * Attività utili alle viste da `day` a `to` (un giorno, una settimana, un mese): tutte quelle aperte
 * (per rimaste indietro e nel periodo), quelle dei giorni richiesti in qualsiasi stato e quelle completate dal primo giorno in poi.
 */
export async function fetchTasks(day: LocalDate, tz: string, to: LocalDate = day): Promise<Task[]> {
  const [rows, shares, me] = await Promise.all([
    tasksFilter(getSupabase().from("tasks").select("*"), day, tz, to).eq("is_private", false),
    currentShares(),
    currentUserId(),
  ]);
  // Le attività condivise da amici arrivano con la RLS (D77), con l'area e l'attenzione di chi le riceve.
  return withPendingTasks(applyShares(check(rows) as Task[], shares, "task", me));
}

/** Filtro comune alle attività pubbliche e riservate di una vista. */
export function tasksFilter<Q extends { is: (c: string, v: null) => Q; or: (f: string) => Q }>(query: Q, day: LocalDate, tz: string, to: LocalDate): Q {
  const dayStart = startOfLocalDay(day, tz).toISOString();
  return query.is("deleted_at", null).or(`status.eq.open,and(date.gte.${day},date.lte.${to}),completed_at.gte."${dayStart}"`);
}

export type { DayEvents };

/** Eventi che possono toccare i giorni da `day` a `to`: quelli vicini, quelli di tutto il giorno recenti e tutte le serie. */
export async function fetchEvents(day: LocalDate, tz: string, to: LocalDate = day): Promise<DayEvents> {
  const [rows, shares, me, overrides, occurrences] = await Promise.all([
    eventsFilter(getSupabase().from("events").select("*"), day, tz, to).eq("is_private", false),
    currentShares(),
    currentUserId(),
    fetchOverrides(),
    fetchOccurrenceOverrides(),
  ]);
  // Un evento esterno spostato nell'app dentro questa finestra si legge anche se la sua data originale è fuori (D81).
  const own = check(rows) as EventRow[];
  const { from, until } = eventsWindow(day, tz, to);
  const moved = overrideIdsMovedInto(overrides, new Set(own.map((e) => e.id)), from, until);
  const extra = moved.length ? (check(await getSupabase().from("events").select("*").in("id", moved).is("deleted_at", null).eq("is_private", false)) as EventRow[]) : [];
  // Gli eventi condivisi da amici arrivano con la RLS (D77): prendono l'area e l'attenzione scelte da chi li riceve.
  const events = applyShares([...own, ...extra], shares, "event", me);
  const data = await withPendingEvents({ events, exceptions: await fetchExceptions(events) }, day, tz, to);
  // Lo stesso evento su Google e su iCloud si mostra una volta sola, quello di Google (D73); poi le modifiche locali (D81).
  return {
    // Gli spostamenti delle singole occorrenze diventano eccezioni della serie (D81).
    exceptions: mergeOccurrenceOverrides(data.exceptions, occurrences),
    events: touchedByOccurrences(applyOverrides(withoutIcloudDuplicates(data.events), overrides), occurrences),
  };
}

/** Gli spostamenti delle singole occorrenze delle serie di Google e iCloud (D81): pochi, quindi tutti insieme. */
export async function fetchOccurrenceOverrides(): Promise<OccurrenceOverride[]> {
  return check(
    await getSupabase().from("event_occurrence_overrides").select("id, event_id, original_start, new_start_at, new_end_at, base_etag, updated_at, hidden"),
  ) as OccurrenceOverride[];
}

/** Sposta una sola occorrenza di una serie esterna; l'originale e le altre occorrenze non cambiano. Serve la connessione. */
export async function saveOccurrenceOverride(
  event: Pick<EventRow, "id" | "gcal_etag" | "icloud_etag">,
  originalStart: Date,
  newStart: Date,
  newEnd: Date | null,
): Promise<void> {
  check(
    await getSupabase()
      .from("event_occurrence_overrides")
      .upsert(
        {
          event_id: event.id,
          original_start: originalStart.toISOString(),
          new_start_at: newStart.toISOString(),
          new_end_at: newEnd?.toISOString() ?? null,
          base_etag: sourceEtag(event),
        },
        { onConflict: "event_id,original_start" },
      )
      .select("id"),
  );
}

/** Rimette l'occorrenza dov'era. */
export async function clearOccurrenceOverride(eventId: string, originalStart: Date): Promise<void> {
  check(await getSupabase().from("event_occurrence_overrides").delete().eq("event_id", eventId).eq("original_start", originalStart.toISOString()).select("id"));
}

/** Le modifiche locali agli eventi di altri calendari (D81): poche, quindi tutte insieme. */
export async function fetchOverrides(): Promise<EventOverride[]> {
  return check(
    await getSupabase().from("event_overrides").select("id, event_id, changed, title, notes, location, start_at, end_at, area_id, attention, base_etag, updated_at, hidden"),
  ) as EventOverride[];
}

/** Salva la modifica locale di un evento esterno; senza differenze (`null`) la toglie. Serve la connessione. */
export async function saveOverride(event: Pick<EventRow, "id" | "gcal_etag" | "icloud_etag">, row: ReturnType<typeof overrideRow>): Promise<void> {
  if (!row) return clearOverride(event.id);
  check(await getSupabase().from("event_overrides").upsert({ event_id: event.id, ...row, base_etag: sourceEtag(event) }, { onConflict: "event_id" }).select("id"));
}

/** Torna all'evento originale. */
export async function clearOverride(eventId: string): Promise<void> {
  check(await getSupabase().from("event_overrides").delete().eq("event_id", eventId).select("id"));
}

/** «Tengo la mia»: l'evento originale è cambiato, la modifica resta e la domanda non torna (D70). */
export async function keepOverride(event: Pick<EventRow, "id" | "gcal_etag" | "icloud_etag">): Promise<void> {
  check(await getSupabase().from("event_overrides").update({ base_etag: sourceEtag(event) }).eq("event_id", event.id).select("id"));
}

/** La finestra degli eventi con orario che una vista legge: da una settimana prima al giorno dopo la fine. */
export function eventsWindow(day: LocalDate, tz: string, to: LocalDate): { from: string; until: string } {
  return { from: startOfLocalDay(addDays(day, -7), tz).toISOString(), until: startOfLocalDay(addDays(to, 1), tz).toISOString() };
}

/** Filtro comune agli eventi pubblici e riservati di una vista: quelli vicini, quelli di tutto il giorno recenti e tutte le serie. */
export function eventsFilter<Q extends { is: (c: string, v: null) => Q; or: (f: string) => Q }>(query: Q, day: LocalDate, tz: string, to: LocalDate): Q {
  const { from, until } = eventsWindow(day, tz, to);
  return query
    .is("deleted_at", null)
    .or(`rrule.not.is.null,and(start_at.gte."${from}",start_at.lt."${until}"),and(all_day.is.true,start_date.lte.${to},start_date.gte.${addDays(day, -60)})`);
}

/** Le eccezioni (occorrenze spostate o cancellate) delle serie tra gli eventi. */
export async function fetchExceptions(events: Pick<EventRow, "id" | "rrule">[]): Promise<EventException[]> {
  const recurring = events.filter((e) => e.rrule).map((e) => e.id);
  return recurring.length ? check(await getSupabase().from("event_exceptions").select("*").in("event_id", recurring)) : [];
}

/** Tutte le ricorrenze: sono poche e servono anche senza rete, per creare la prossima attività. */
export async function fetchRecurrences(): Promise<Recurrence[]> {
  return withPendingRecurrences(check(await getSupabase().from("recurrences").select("*")));
}

const recurrencesQuery = { queryKey: ["recurrences"], queryFn: fetchRecurrences, staleTime: 5 * 60_000 };
export const listsQuery = { queryKey: ["lists"], queryFn: fetchLists, staleTime: Infinity };

/** Scaricate all'apertura, così sono già in cache quando la rete manca. */
export function prefetchReferenceData() {
  void queryClient.prefetchQuery(recurrencesQuery);
  void queryClient.prefetchQuery(listsQuery);
}

async function findRecurrence(id: string): Promise<Recurrence | null> {
  try {
    return (await queryClient.ensureQueryData(recurrencesQuery)).find((r) => r.id === id) ?? null;
  } catch {
    return null;
  }
}

export type TaskInput = Pick<
  Task,
  "title" | "notes" | "date" | "time" | "duration_min" | "due_date" | "window_start" | "attention" | "area_id"
> &
  Partial<Pick<Task, "remind" | "is_private">>;

export type RepeatInput =
  | { kind: "none" }
  | { kind: "fixed"; rrule: string; until?: LocalDate | null }
  | { kind: "after_completion"; intervalDays: number; until?: LocalDate | null };

function templateFrom(input: TaskInput, startDate: LocalDate): RecurrenceTemplate {
  return {
    title: input.title,
    notes: input.notes,
    time: input.time,
    duration_min: input.duration_min,
    area_id: input.area_id,
    attention: input.attention,
    remind: input.remind ?? false,
    start_date: startDate,
  };
}

function insert(table: Table, row: Row & { id: string }): Op {
  return { kind: "insert", table, row };
}

function recurrenceInsert(id: string, input: TaskInput, repeat: Exclude<RepeatInput, { kind: "none" }>, startDate: LocalDate): Op {
  return insert("recurrences", {
    id,
    kind: repeat.kind,
    rrule: repeat.kind === "fixed" ? repeat.rrule : null,
    interval_days: repeat.kind === "after_completion" ? repeat.intervalDays : null,
    until: repeat.until ?? null,
    template: templateFrom(input, startDate),
  });
}

/**
 * Crea un'attività e ne restituisce l'id; con una ripetizione crea anche la ricorrenza di cui è la prima occorrenza.
 * Le occorrenze successive di una ripetizione fissa nascono alla prossima sincronizzazione (`materializeRecurrences`).
 */
/** Le modifiche a un elemento riservato vanno dritte al server; le altre passano dalla outbox (technical-design.md, 6.1). */
function writer(isPrivate: boolean | undefined) {
  return isPrivate ? commitDirect : commit;
}

/** Vero se l'attività (anche solo l'id) o la modifica la rendono riservata. */
function touchesPrivate(task: Pick<Task, "id"> | Task, patch: Partial<Task>): boolean {
  return ("is_private" in task && !!task.is_private) || patch.is_private === true;
}

export async function createTask(input: TaskInput, repeat: RepeatInput, today: LocalDate): Promise<string> {
  const row: Partial<Task> & { id: string } = { id: uuidv7(), ...input };
  const ops: Op[] = [];
  // Una riservata non si ripete: il modello della ricorrenza, con il titolo, resterebbe sul dispositivo.
  if (repeat.kind !== "none" && !input.is_private) {
    row.date = input.date ?? today;
    row.recurrence_id = uuidv7();
    row.source = "recurrence";
    ops.push(recurrenceInsert(row.recurrence_id, input, repeat, row.date));
  }
  await writer(input.is_private)([...ops, insert("tasks", row)]);
  return row.id;
}

/**
 * Trasforma un evento dell'app in un'attività, o in un promemoria (D84), in un solo passo.
 * Una serie diventa un'attività ricorrente da questo giorno in poi e l'evento finisce il giorno prima.
 * Restituisce l'annullamento: l'evento torna com'era e l'attività (con le sue ripetizioni) si elimina.
 */
export async function convertEventToTask(event: EventRow, plan: EventToTaskPlan): Promise<() => Promise<void>> {
  const row: Partial<Task> & { id: string } = { id: uuidv7(), ...plan.task };
  const ops: Op[] = [];
  if (plan.repeat.kind === "fixed") {
    row.recurrence_id = uuidv7();
    row.source = "recurrence";
    ops.push(recurrenceInsert(row.recurrence_id, plan.task, plan.repeat, plan.task.date));
  }
  const eventOp = (patch: Partial<EventRow>): Op => ({ kind: "update", table: "events", patch, where: byId(event.id), snapshot: { ...event, ...patch } });
  await writer(event.is_private)([...ops, insert("tasks", row), eventOp(plan.eventPatch)]);

  return async () => {
    const removed = new Date().toISOString();
    const undo: Op[] = [eventOp({ deleted_at: event.deleted_at, rrule: event.rrule })];
    if (row.recurrence_id) {
      undo.push({ kind: "update", table: "recurrences", patch: { active: false }, where: byId(row.recurrence_id) });
      // Anche le attività già create dalla ripetizione, se non sono state spuntate.
      undo.push({ kind: "update", table: "tasks", patch: { deleted_at: removed }, where: [["recurrence_id", "eq", row.recurrence_id], ["status", "eq", "open"]] });
    }
    undo.push({ kind: "update", table: "tasks", patch: { deleted_at: removed }, where: byId(row.id) });
    await writer(event.is_private)(undo);
  };
}

/**
 * Trasforma un evento di Google o iCloud in un'attività o in un promemoria (D84): l'evento resta sul suo calendario
 * ma si nasconde nell'app (di una serie, solo questa occorrenza). Serve la connessione. Restituisce l'annullamento.
 */
export async function convertExternalEventToTask(
  event: EventRow,
  occurrence: { originalStart: Date; end: Date | null; exceptionId?: string | null },
  plan: EventToTaskPlan,
): Promise<() => Promise<void>> {
  const db = getSupabase();
  const original = occurrence.originalStart.toISOString();
  let unhide: () => Promise<void>;
  if (event.rrule) {
    // Un'occorrenza già spostata nell'app ha la sua riga: si segna quella, altrimenti se ne crea una al suo posto.
    const moved = !!occurrence.exceptionId?.startsWith("occ:");
    const rows = db.from("event_occurrence_overrides");
    if (moved) check(await rows.update({ hidden: true }).eq("event_id", event.id).eq("original_start", original).select("id"));
    else {
      const durationMs = event.start_at && event.end_at ? Date.parse(event.end_at) - Date.parse(event.start_at) : 0;
      const end = durationMs > 0 ? new Date(occurrence.originalStart.getTime() + durationMs).toISOString() : null;
      check(await rows.insert({ event_id: event.id, original_start: original, new_start_at: original, new_end_at: end, hidden: true, base_etag: sourceEtag(event) }).select("id"));
    }
    unhide = async () => {
      const again = db.from("event_occurrence_overrides");
      check(await (moved ? again.update({ hidden: false }) : again.delete()).eq("event_id", event.id).eq("original_start", original).select("id"));
    };
  } else {
    const edited = !!event.override;
    const rows = db.from("event_overrides");
    if (edited) check(await rows.update({ hidden: true }).eq("event_id", event.id).select("id"));
    else check(await rows.insert({ event_id: event.id, changed: [], hidden: true, base_etag: sourceEtag(event) }).select("id"));
    unhide = async () => {
      const again = db.from("event_overrides");
      check(await (edited ? again.update({ hidden: false }) : again.delete()).eq("event_id", event.id).select("id"));
    };
  }
  const taskId = await createTask(plan.task, { kind: "none" }, plan.task.date);
  return async () => {
    await updateTask({ id: taskId }, { deleted_at: new Date().toISOString() });
    await unhide();
  };
}

/** Modifica un'attività. Passare l'attività intera permette di mostrarla subito anche nelle viste che non l'avevano. */
function taskUpdate(task: Pick<Task, "id"> | Task, patch: Partial<Task>): Op {
  const snapshot = "title" in task ? { ...task, ...patch } : undefined;
  return { kind: "update", table: "tasks", patch, where: byId(task.id), snapshot };
}

export async function updateTask(task: Pick<Task, "id"> | Task, patch: Partial<Task>): Promise<void> {
  await writer(touchesPrivate(task, patch))([taskUpdate(task, patch)]);
}

/** Salva le modifiche a un'attività e, se richiesta, le aggiunge una ripetizione. */
export async function saveTask(task: Task, input: TaskInput, repeat: RepeatInput, today: LocalDate): Promise<void> {
  if (task.recurrence_id || repeat.kind === "none" || touchesPrivate(task, input)) return updateTask(task, input);
  const date = input.date ?? today;
  const recurrenceId = uuidv7();
  await commit([
    recurrenceInsert(recurrenceId, input, repeat, date),
    taskUpdate(task, { ...input, recurrence_id: recurrenceId, date }),
  ]);
}

/** Ferma una ricorrenza ed elimina le occorrenze future non ancora completate. */
export async function stopRecurrence(recurrenceId: string, today: LocalDate): Promise<void> {
  await commit([
    { kind: "update", table: "recurrences", patch: { active: false }, where: byId(recurrenceId) },
    {
      kind: "update",
      table: "tasks",
      patch: { deleted_at: new Date().toISOString() },
      where: [
        ["recurrence_id", "eq", recurrenceId],
        ["status", "eq", "open"],
        ["date", "gt", today],
      ],
    },
  ]);
}

function taskFromTemplate(recurrenceId: string, template: RecurrenceTemplate, id: string, date: LocalDate) {
  return {
    id,
    title: template.title,
    notes: template.notes,
    date,
    time: template.time,
    duration_min: template.duration_min,
    area_id: template.area_id,
    attention: template.attention,
    remind: template.remind ?? false,
    recurrence_id: recurrenceId,
    source: "recurrence" as const,
  };
}

/**
 * Crea le attività dei prossimi 14 giorni per le ricorrenze a calendario fisso.
 * Gli id sono deterministici: ripetere l'operazione, anche da un altro dispositivo, non duplica nulla
 * e un'occorrenza eliminata non viene ricreata. Serve la rete: senza, si rifà alla prossima sincronizzazione.
 */
export async function materializeRecurrences(today: LocalDate): Promise<number> {
  const supabase = getSupabase();
  const recurrences: Recurrence[] = check(
    await supabase.from("recurrences").select("*").eq("kind", "fixed").eq("active", true),
  );
  const rows = [];
  for (const r of recurrences) {
    for (const date of datesToMaterialize(r, today)) {
      rows.push(taskFromTemplate(r.id, r.template, await deterministicId(`${r.id}:${date}`), date));
    }
  }
  if (!rows.length) return 0;
  const created: { id: string }[] = check(
    await supabase.from("tasks").upsert(rows, { onConflict: "id", ignoreDuplicates: true }).select("id"),
  );
  return created.length;
}

function nextInstanceId(task: Pick<Task, "id" | "recurrence_id">) {
  return deterministicId(`${task.recurrence_id}:after:${task.id}`);
}

/** Completa un'attività; se appartiene a una ricorrenza "N giorni dopo" crea anche la prossima. */
export async function completeTask(task: Task, completedAt: Date, tz: string): Promise<void> {
  const at = completedAt.toISOString();
  const ops = [taskUpdate(task, completePatch(completedAt)), ...reminderToggledOps(task, true, at), ...shoppingTaskToggledOps(task, true, at)];
  const recurrence = task.recurrence_id ? await findRecurrence(task.recurrence_id) : null;
  const date = recurrence ? nextAfterCompletion(recurrence, localDateString(completedAt, tz)) : null;
  if (recurrence && date) {
    ops.push(insert("tasks", taskFromTemplate(recurrence.id, recurrence.template, await nextInstanceId(task), date)));
  }
  await writer(task.is_private)(ops);
}

/**
 * Elimina un'attività (reversibile). Se era la preparazione di un pasto, il pasto resta da preparare senza promemoria;
 * se era un articolo urgente, l'articolo resta nella Spesa non più urgente.
 */
export async function removeTask(task: Task): Promise<void> {
  await writer(task.is_private)([taskUpdate(task, { deleted_at: new Date().toISOString() }), ...reminderRemovedOps(task), ...shoppingTaskRemovedOps(task)]);
}

/** Annulla un'eliminazione appena fatta. */
export async function restoreTask(task: Task): Promise<void> {
  await writer(task.is_private)([taskUpdate(task, { deleted_at: null }), ...reminderRestoredOps(task), ...shoppingTaskRestoredOps(task)]);
}

/** Rimette da fare un'attività; l'attività successiva della ricorrenza si toglie, se è ancora intatta. */
export async function reopenTask(task: Task): Promise<void> {
  const now = new Date().toISOString();
  const ops = [taskUpdate(task, reopenPatch()), ...reminderToggledOps(task, false, now), ...shoppingTaskToggledOps(task, false, now)];
  if (task.recurrence_id) {
    ops.push({
      kind: "delete",
      table: "tasks",
      where: [
        ["id", "eq", await nextInstanceId(task)],
        ["status", "eq", "open"],
      ],
    });
  }
  await writer(task.is_private)(ops);
}

export type EventInput = Pick<
  EventRow,
  "title" | "notes" | "location" | "start_at" | "end_at" | "all_day" | "start_date" | "end_date" | "tz" | "rrule" | "area_id" | "attention"
> & { kind?: EventRow["kind"]; is_private?: boolean };

export async function createEvent(input: EventInput): Promise<string> {
  const id = uuidv7();
  await writer(input.is_private)([insert("events", { id, ...input })]);
  return id;
}

export async function updateEvent(event: EventRow, patch: Partial<EventRow>): Promise<void> {
  await writer(event.is_private || patch.is_private === true)([
    { kind: "update", table: "events", patch, where: byId(event.id), snapshot: { ...event, ...patch } },
  ]);
}

/** Cancella una sola occorrenza di un evento ricorrente. */
export async function cancelOccurrence(event: Pick<EventRow, "id" | "is_private">, originalStart: Date): Promise<void> {
  await writer(event.is_private)([
    {
      kind: "insert",
      table: "event_exceptions",
      row: { id: uuidv7(), event_id: event.id, original_start: originalStart.toISOString(), cancelled: true },
      onConflict: "event_id,original_start",
      merge: true,
    },
  ]);
}

/**
 * Sposta una sola occorrenza di una serie creata nell'app: è un'eccezione della serie (`event_exceptions`), che nessuna sync
 * riscrive. Passa dalla outbox, quindi funziona anche senza rete. Le altre occorrenze e la serie non cambiano.
 */
export async function moveOccurrence(event: Pick<EventRow, "id" | "is_private">, originalStart: Date, newStart: Date, newEnd: Date | null): Promise<void> {
  await writer(event.is_private)([
    {
      kind: "insert",
      table: "event_exceptions",
      row: {
        id: uuidv7(),
        event_id: event.id,
        original_start: originalStart.toISOString(),
        cancelled: false,
        new_start_at: newStart.toISOString(),
        new_end_at: newEnd?.toISOString() ?? null,
      },
      onConflict: "event_id,original_start",
      merge: true,
    },
  ]);
}

/** Rimette l'occorrenza dov'era: toglie l'eccezione. */
export async function resetOccurrence(event: Pick<EventRow, "id" | "is_private">, originalStart: Date): Promise<void> {
  await writer(event.is_private)([
    {
      kind: "delete",
      table: "event_exceptions",
      where: [
        ["event_id", "eq", event.id],
        ["original_start", "eq", originalStart.toISOString()],
      ],
    },
  ]);
}

export async function fetchLogCategories(): Promise<LogCategory[]> {
  return check(
    await getSupabase()
      .from("log_categories")
      .select("id, name, color, is_sensitive, track_last, keywords, sort_order")
      .order("sort_order"),
  );
}

export async function fetchLists(): Promise<List[]> {
  return check(await getSupabase().from("lists").select("id, kind, name, parent_id, owner_id").order("created_at"));
}

/**
 * L'id della lista principale, dalla cache: si trova anche senza rete. Mai una sottolista della Spesa né una
 * lista ricevuta da un amico (D77).
 */
export async function listId(kind: List["kind"]): Promise<string> {
  const me = await currentUserId();
  const list = (await queryClient.ensureQueryData(listsQuery)).find((l) => l.kind === kind && !l.parent_id && (!l.owner_id || !me || l.owner_id === me));
  if (!list) throw new Error(`Lista mancante: ${kind}`);
  return list.id;
}

/** Con un link l'articolo nasce con `source = 'link'`: i metadati si recuperano dopo (incremento 8). */
export async function createWishlistItem(name: string, url: string | null): Promise<string> {
  const id = uuidv7();
  await commit([insert("wishlist_items", { id, list_id: await listId("wishlist"), name, url, source: url ? "link" : "manual" })]);
  return id;
}

/** Eliminazione reversibile (soft delete), usata dall'annullamento. */
export async function softDelete(
  table: "tasks" | "events" | "shopping_items" | "wishlist_items" | "log_entries" | "workouts",
  id: string,
): Promise<void> {
  await commit([{ kind: "update", table, patch: { deleted_at: new Date().toISOString() }, where: byId(id) }]);
}

export type ImportResult = { created: number; existing: number };

const IMPORT_CHUNK = 200;

async function insertNew(table: "events" | "tasks" | "event_exceptions", rows: object[], onConflict = "id"): Promise<string[]> {
  const created: string[] = [];
  for (let i = 0; i < rows.length; i += IMPORT_CHUNK) {
    const result: { id: string }[] = check(
      await getSupabase()
        .from(table)
        .upsert(rows.slice(i, i + IMPORT_CHUNK), { onConflict, ignoreDuplicates: true })
        .select("id"),
    );
    created.push(...result.map((r) => r.id));
  }
  return created;
}

/**
 * Salva gli elementi scelti nell'anteprima di un file .ics.
 * L'id deriva dall'UID del file: importare di nuovo lo stesso file non duplica nulla
 * e un elemento eliminato nell'app non viene ricreato.
 */
export async function importItems(items: ImportItem[], tz: string): Promise<ImportResult> {
  const events = [];
  const tasks = [];
  const exceptionsByEvent = new Map<string, ReturnType<typeof toExceptionInputs>>();
  for (const item of items) {
    if (item.kind === "task") {
      tasks.push({ id: await deterministicId(`ics-task:${item.uid}`), ...toTaskInput(item, tz) });
    } else {
      const id = await deterministicId(`ics:${item.uid}`);
      events.push({ id, ...toEventInput(item) });
      exceptionsByEvent.set(id, toExceptionInputs(item));
    }
  }
  const createdEvents = await insertNew("events", events);
  const exceptions = createdEvents.flatMap((eventId) =>
    (exceptionsByEvent.get(eventId) ?? []).map((ex) => ({ id: uuidv7(), event_id: eventId, ...ex })),
  );
  await insertNew("event_exceptions", exceptions, "event_id,original_start");
  const createdTasks = await insertNew("tasks", tasks);
  const created = createdEvents.length + createdTasks.length;
  return { created, existing: items.length - created };
}

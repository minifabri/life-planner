import { addDays, startOfLocalDay, type LocalDate } from "../dates/local";
import { inPantry } from "../shopping/pantry";
import type { DayMark, EventException, EventRow, LaundryLoad, LogEntry, Medicine, MedicineDose, MealMemory, Movie, MealPlan, Outfit, OutfitFeedback, OutfitPlan, QuestionAnswer, Recurrence, ShoppingItem, Task, WardrobeItem, WardrobeWear, WishlistItem, Workout } from "../supabase/types";

/**
 * Una modifica ai dati, descritta in modo che si possa sia inviare a Supabase
 * sia applicare ai dati in cache mentre aspetta nella outbox (technical-design.md, 6.1).
 */
export type Table =
  | "tasks"
  | "events"
  | "event_exceptions"
  | "recurrences"
  | "meal_plans"
  | "meal_memory"
  | "shopping_items"
  | "wishlist_items"
  | "log_entries"
  | "workouts"
  | "day_marks"
  | "wardrobe_items"
  | "outfits"
  | "wardrobe_wears"
  | "outfit_feedback"
  | "outfit_plans"
  | "laundry_loads"
  | "question_answers"
  | "medicines"
  | "medicine_doses"
  | "movies";

export type Row = Record<string, unknown>;
export type Filter = [column: string, op: "eq" | "gt", value: string | number | boolean];

export type Op =
  /**
   * Inserimento. Rifarlo non duplica: una riga che esiste già (stessa chiave `onConflict`, di norma l'id)
   * resta com'è, oppure viene aggiornata se `merge` è vero.
   */
  | { kind: "insert"; table: Table; row: Row & { id: string }; onConflict?: string; merge?: boolean }
  /** Aggiornamento delle righe che rispettano i filtri. `snapshot` è la riga intera dopo la modifica, se nota. */
  | { kind: "update"; table: Table; patch: Row; where: Filter[]; snapshot?: Row & { id: string } }
  | { kind: "delete"; table: Table; where: Filter[] };

export function byId(id: string): Filter[] {
  return [["id", "eq", id]];
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * Uguaglianza di due valori di una colonna. Due istanti sono uguali se indicano lo stesso momento, comunque siano scritti:
 * il server restituisce "2026-12-03T09:00:00+00:00", il client scrive "2026-12-03T09:00:00.000Z".
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "string" && typeof b === "string" && ISO_INSTANT.test(a) && ISO_INSTANT.test(b)) {
    const [x, y] = [new Date(a).getTime(), new Date(b).getTime()];
    return !Number.isNaN(x) && x === y;
  }
  return false;
}

function matches(row: Row, where: Filter[]): boolean {
  return where.every(([column, op, value]) => {
    const actual = row[column];
    if (op === "eq") return sameValue(actual, value);
    return actual !== null && actual !== undefined && (actual as string | number) > (value as string | number);
  });
}

function sameKey(a: Row, b: Row, onConflict = "id"): boolean {
  return onConflict.split(",").every((column) => sameValue(a[column], b[column]));
}

/**
 * Applica una modifica a un elenco di righe già in cache.
 * `complete` aggiunge a una riga nuova i valori che di solito mette il database;
 * `accepts` dice se una riga nuova appartiene a questo elenco.
 */
function applyToRows<T extends { id: string }>(
  rows: T[],
  op: Op,
  complete: (row: Row & { id: string }) => T,
  accepts: (row: T) => boolean = () => true,
): T[] {
  if (op.kind === "delete") return rows.filter((r) => !matches(r, op.where));
  if (op.kind === "insert") {
    const existing = rows.findIndex((r) => sameKey(r, op.row, op.onConflict));
    if (existing === -1) {
      const row = complete(op.row);
      return accepts(row) ? [...rows, row] : rows;
    }
    if (!op.merge) return rows;
    return rows.map((r, i) => (i === existing ? { ...r, ...op.row, id: r.id } : r));
  }
  let found = false;
  const next = rows.map((r) => {
    if (!matches(r, op.where)) return r;
    found = true;
    return { ...r, ...op.patch };
  });
  if (!found && op.snapshot) {
    const row = complete(op.snapshot);
    if (accepts(row)) next.push(row);
  }
  return next;
}

function completeTask(at: string) {
  return (row: Row & { id: string }): Task => ({
    notes: null,
    date: null,
    time: null,
    duration_min: null,
    due_date: null,
    window_start: null,
    attention: "low",
    remind: false,
    area_id: null,
    status: "open",
    completed_at: null,
    original_date: null,
    recurrence_id: null,
    source: "manual",
    meal_plan_id: null,
    event_id: null,
    shopping_item_id: null,
    laundry_group: null,
    is_private: false,
    deleted_at: null,
    created_at: at,
    updated_at: at,
    ...(row as Partial<Task> & { id: string; title: string }),
  });
}

function completeEvent(at: string) {
  return (row: Row & { id: string }): EventRow => ({
    notes: null,
    location: null,
    start_at: null,
    end_at: null,
    all_day: false,
    start_date: null,
    end_date: null,
    tz: "Europe/Rome",
    rrule: null,
    area_id: null,
    attention: "low",
    source: "app",
    kind: "event",
    gcal_calendar_id: null,
    gcal_event_id: null,
    gcal_etag: null,
    icloud_calendar_id: null,
    icloud_href: null,
    icloud_etag: null,
    lesson: null,
    is_private: false,
    deleted_at: null,
    created_at: at,
    updated_at: at,
    ...(row as Partial<EventRow> & { id: string; title: string }),
  });
}

/**
 * Le attività di una vista del giorno dopo una modifica in attesa (`at` è il momento della modifica).
 * Le riservate non passano mai da qui: si scrivono direttamente e non restano in cache (`commitDirect`).
 */
export function applyToTasks(tasks: Task[], op: Op, at: string): Task[] {
  if (op.table !== "tasks") return tasks;
  return applyToRows(tasks, op, completeTask(at), (t) => !t.is_private).filter((t) => !t.deleted_at && !t.is_private);
}

/** Stesso criterio della query `fetchEvents`: l'evento può toccare i giorni da `day` a `to` (di norma un giorno solo). */
export function eventTouchesDay(event: EventRow, day: LocalDate, tz: string, to: LocalDate = day): boolean {
  if (event.rrule) return true;
  if (event.start_at) {
    const first = startOfLocalDay(addDays(day, -7), tz).toISOString();
    const end = startOfLocalDay(addDays(to, 1), tz).toISOString();
    const start = new Date(event.start_at).toISOString();
    if (start >= first && start < end) return true;
  }
  return event.all_day && !!event.start_date && event.start_date <= to && event.start_date >= addDays(day, -60);
}

export type DayEvents = { events: EventRow[]; exceptions: EventException[] };

/** Gli eventi di una vista (un giorno, oppure i giorni da `day` a `to`) dopo una modifica in attesa. */
export function applyToDayEvents(data: DayEvents, op: Op, at: string, day: LocalDate, tz: string, to: LocalDate = day): DayEvents {
  if (op.table === "events") {
    const events = applyToRows(data.events, op, completeEvent(at), (e) => !e.is_private && eventTouchesDay(e, day, tz, to)).filter(
      (e) => !e.deleted_at && !e.is_private && eventTouchesDay(e, day, tz, to),
    );
    return { events, exceptions: data.exceptions };
  }
  if (op.table === "event_exceptions") {
    const exceptions = applyToRows(
      data.exceptions,
      op,
      (row) => ({ cancelled: false, new_start_at: null, new_end_at: null, ...(row as Partial<EventException> & { id: string }) }) as EventException,
      (ex) => data.events.some((e) => e.id === ex.event_id),
    );
    return { events: data.events, exceptions };
  }
  return data;
}

export function applyToRecurrences(recurrences: Recurrence[], op: Op): Recurrence[] {
  if (op.table !== "recurrences") return recurrences;
  return applyToRows(recurrences, op, (row) => ({ active: true, until: null, rrule: null, interval_days: null, ...row }) as Recurrence);
}

/** La lista della spesa dopo una modifica in attesa. */
export function applyToShopping(items: ShoppingItem[], op: Op, at: string): ShoppingItem[] {
  if (op.table !== "shopping_items") return items;
  return applyToRows(
    items,
    op,
    (row) =>
      ({ quantity: null, department: null, checked: false, checked_at: null, finished_at: null, urgent: false, task_id: null, deleted_at: null, created_at: at, ...row }) as ShoppingItem,
  ).filter((i) => !i.deleted_at);
}

/** Gli articoli in casa dopo una modifica in attesa: restano anche quelli tolti dalla lista della spesa. */
export function applyToPantry(items: ShoppingItem[], op: Op, at: string): ShoppingItem[] {
  if (op.table !== "shopping_items") return items;
  return applyToRows(
    items,
    op,
    (row) =>
      ({ quantity: null, department: null, checked: false, checked_at: null, finished_at: null, urgent: false, task_id: null, deleted_at: null, created_at: at, ...row }) as ShoppingItem,
    inPantry,
  ).filter(inPantry);
}

/** I pasti di una settimana (da `from` a `to`, inclusi) dopo una modifica in attesa. */
export function applyToMeals(meals: MealPlan[], op: Op, from: LocalDate, to: LocalDate): MealPlan[] {
  if (op.table !== "meal_plans") return meals;
  return applyToRows(
    meals,
    op,
    (row) => ({ eaten_out: false, condiments: "", prepared: false, prepared_at: null, reminder_task_id: null, ...row }) as MealPlan,
    (m) => m.date >= from && m.date <= to,
  );
}

export function applyToMealMemory(memory: MealMemory[], op: Op): MealMemory[] {
  if (op.table !== "meal_memory") return memory;
  return applyToRows(memory, op, (row) => ({ nutrients: null, hidden_at: null, snoozed_until: null, ...row }) as MealMemory);
}

/**
 * Le registrazioni non riservate del Log dopo una modifica in attesa.
 * Le riservate non passano mai da qui: non entrano nella outbox né nella cache salvata.
 */
export function applyToLog(entries: LogEntry[], op: Op, at: string): LogEntry[] {
  if (op.table !== "log_entries") return entries;
  return applyToRows(
    entries,
    op,
    (row) =>
      ({ category_id: null, notes: null, time: null, tags: [], is_sensitive: false, deleted_at: null, created_at: at, ...(row as Partial<LogEntry> & { id: string }) }) as LogEntry,
    (e) => !e.is_sensitive,
  )
    .filter((e) => !e.deleted_at && !e.is_sensitive)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** La wishlist dopo una modifica in attesa: gli articoli nuovi in testa, come li ordina la lettura dal server. */
export function applyToWishlist(items: WishlistItem[], op: Op, at: string): WishlistItem[] {
  if (op.table !== "wishlist_items") return items;
  return applyToRows(
    items,
    op,
    (row) =>
      ({
        brand: null,
        category: null,
        url: null,
        price_amount: null,
        price_currency: null,
        price_is_estimate: false,
        image_url: null,
        notes: null,
        interest: 2,
        status: "wanted",
        source: "manual",
        garment: null,
        colors: [],
        styles: [],
        shipment_event_id: null,
        arrived_on: null,
        return_by: null,
        return_task_id: null,
        metadata_fetched_at: null,
        deleted_at: null,
        created_at: at,
        ...(row as Partial<WishlistItem> & { id: string }),
      }) as WishlistItem,
  )
    .filter((i) => !i.deleted_at)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Gli outfit dopo una modifica in attesa, dal più recente. */
export function applyToOutfits(outfits: Outfit[], op: Op, at: string): Outfit[] {
  if (op.table !== "outfits") return outfits;
  return applyToRows(
    outfits,
    op,
    (row) =>
      ({
        name: null,
        item_ids: [],
        styles: [],
        occasions: [],
        seasons: [],
        favorite: false,
        notes: null,
        deleted_at: null,
        created_at: at,
        updated_at: at,
        ...(row as Partial<Outfit> & { id: string }),
      }) as Outfit,
  )
    .filter((o) => !o.deleted_at)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Lo storico degli utilizzi dopo una modifica in attesa, dal giorno più recente. */
export function applyToWears(wears: WardrobeWear[], op: Op, at: string): WardrobeWear[] {
  if (op.table !== "wardrobe_wears") return wears;
  return applyToRows(
    wears,
    op,
    (row) => ({ outfit_id: null, item_ids: [], created_at: at, ...(row as Partial<WardrobeWear> & { id: string; worn_on: string }) }) as WardrobeWear,
  ).sort((a, b) => b.worn_on.localeCompare(a.worn_on) || b.created_at.localeCompare(a.created_at));
}

/** Le pianificazioni degli outfit dopo una modifica in attesa, dal giorno più vicino. */
export function applyToPlans(plans: OutfitPlan[], op: Op, at: string): OutfitPlan[] {
  if (op.table !== "outfit_plans") return plans;
  return applyToRows(
    plans,
    op,
    (row) => ({ event_id: null, label: null, outfit_id: null, item_ids: [], created_at: at, ...(row as Partial<OutfitPlan> & { id: string; date: string }) }) as OutfitPlan,
  ).sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));
}

/** Lo storico delle lavatrici dopo una modifica in attesa, dalla più recente. */
export function applyToLoads(loads: LaundryLoad[], op: Op, at: string): LaundryLoad[] {
  if (op.table !== "laundry_loads") return loads;
  return applyToRows(
    loads,
    op,
    (row) => ({ wash_group: null, item_ids: [], task_id: null, created_at: at, ...(row as Partial<LaundryLoad> & { id: string; washed_on: string }) }) as LaundryLoad,
  ).sort((a, b) => b.washed_on.localeCompare(a.washed_on) || b.created_at.localeCompare(a.created_at));
}

/** Le risposte alle domande dopo una modifica in attesa. */
export function applyToAnswers(answers: QuestionAnswer[], op: Op, at: string): QuestionAnswer[] {
  if (op.table !== "question_answers") return answers;
  return applyToRows(answers, op, (row) => ({ created_at: at, ...(row as Omit<QuestionAnswer, "created_at">) }));
}

/** Le medicine dopo una modifica in attesa, in ordine di nome. */
export function applyToMedicines(medicines: Medicine[], op: Op, at: string): Medicine[] {
  if (op.table !== "medicines") return medicines;
  return applyToRows(
    medicines,
    op,
    (row) =>
      ({
        kind: "medicine",
        morning: true,
        evening: false,
        schedule: "daily",
        weekdays: [],
        cycle_on: null,
        cycle_off: null,
        cycle_unit: "week",
        end_date: null,
        created_at: at,
        updated_at: at,
        ...(row as Partial<Medicine> & { id: string; name: string; start_date: string }),
      }) as Medicine,
  ).sort((a, b) => a.name.localeCompare(b.name, "it"));
}

/** Le risposte sulle medicine dopo una modifica in attesa. */
export function applyToDoses(doses: MedicineDose[], op: Op, at: string): MedicineDose[] {
  if (op.table !== "medicine_doses") return doses;
  if (op.kind === "insert" && op.merge) {
    // Una risposta cambiata (per esempio da "ricordamelo" a "presa") aggiorna anche l'orario della modifica.
    return applyToRows(doses, { ...op, row: { ...op.row, updated_at: at } }, (row) => ({ remind_at: null, created_at: at, updated_at: at, ...(row as Omit<MedicineDose, "created_at" | "updated_at" | "remind_at">) }) as MedicineDose);
  }
  return applyToRows(doses, op, (row) => ({ remind_at: null, created_at: at, updated_at: at, ...(row as Omit<MedicineDose, "created_at" | "updated_at" | "remind_at">) }) as MedicineDose);
}

/** I giudizi sulle combinazioni dopo una modifica in attesa. */
export function applyToFeedback(feedback: OutfitFeedback[], op: Op, at: string): OutfitFeedback[] {
  if (op.table !== "outfit_feedback") return feedback;
  return applyToRows(feedback, op, (row) => ({ created_at: at, ...(row as Omit<OutfitFeedback, "created_at">) }));
}

/** Il guardaroba dopo una modifica in attesa: i capi nuovi in testa, come li ordina la lettura dal server. */
export function applyToWardrobe(items: WardrobeItem[], op: Op, at: string): WardrobeItem[] {
  if (op.table !== "wardrobe_items") return items;
  return applyToRows(
    items,
    op,
    (row) =>
      ({
        name: null,
        image_path: null,
        thumb_path: null,
        image_url: null,
        subcategory: null,
        colors: [],
        seasons: [],
        styles: [],
        occasions: [],
        material: null,
        brand: null,
        warmth: null,
        layerable: true,
        status: "clean",
        favorite: false,
        notes: null,
        wash_group: null,
        wishlist_item_id: null,
        deleted_at: null,
        created_at: at,
        updated_at: at,
        ...(row as Partial<WardrobeItem> & { id: string }),
      }) as WardrobeItem,
  )
    .filter((i) => !i.deleted_at)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Gli allenamenti dei giorni da `from` a `to` (inclusi) dopo una modifica in attesa. */
export function applyToWorkouts(workouts: Workout[], op: Op, at: string, from: LocalDate, to: LocalDate): Workout[] {
  if (op.table !== "workouts") return workouts;
  const inRange = (w: Workout) => w.date >= from && w.date <= to;
  return applyToRows(
    workouts,
    op,
    (row) =>
      ({
        time: null,
        duration_min: null,
        notes: null,
        status: "planned",
        completed_at: null,
        distance_m: null,
        energy_kcal: null,
        avg_hr: null,
        source: "app",
        health_id: null,
        deleted_at: null,
        created_at: at,
        updated_at: at,
        ...(row as Partial<Workout> & { id: string }),
      }) as Workout,
    inRange,
  ).filter((w) => !w.deleted_at && inRange(w));
}

/** I segni dei giorni da `from` a `to` (inclusi) dopo una modifica in attesa. */
export function applyToDayMarks(marks: DayMark[], op: Op, from: LocalDate, to: LocalDate): DayMark[] {
  if (op.table !== "day_marks") return marks;
  return applyToRows(marks, op, (row) => row as DayMark, (m) => m.date >= from && m.date <= to);
}

/** Esito di un invio, dal codice HTTP della risposta (0 = la richiesta non è partita o non è arrivata). */
export type SendOutcome = "done" | "retry" | "rejected";

/**
 * Senza rete, con il server in difficoltà o con la sessione da rinnovare si riprova più tardi.
 * Un rifiuto vero (dato non valido, permesso negato) non cambierà riprovando: la modifica si scarta.
 */
export function classifyStatus(status: number, hasError: boolean): SendOutcome {
  if (!hasError && status >= 200 && status < 300) return "done";
  if (status === 0 || status >= 500 || status === 401 || status === 408 || status === 429) return "retry";
  return "rejected";
}

/** I film dopo una modifica in attesa. */
export function applyToMovies(movies: Movie[], op: Op, at: string): Movie[] {
  if (op.table !== "movies") return movies;
  return applyToRows(movies, op, (row) => ({
    tmdb_id: null,
    original_title: null,
    year: null,
    poster_path: null,
    overview: null,
    runtime_min: null,
    genres: [],
    status: "to_watch",
    watched_at: null,
    rating: null,
    liked: [],
    event_id: null,
    cinema: false,
    cinema_until: null,
    cinema_estimate: false,
    release_date: null,
    created_at: at,
    updated_at: at,
    ...(row as Partial<Movie> & { id: string; list_id: string; title: string }),
  }));
}

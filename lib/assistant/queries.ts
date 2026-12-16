// Letture del database per gli strumenti del dot (incremento 56). Stesse regole di `chatgpt-actions` (technical-design.md, 9.9):
// con la chiave di servizio la RLS non vale, quindi ogni query filtra per `owner_id`; gli elementi riservati, il Log e le medicine
// non si leggono mai. Ciò che non è consentito dai permessi per sezione non viene nemmeno richiesto al database.
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildAgenda, buildLists, type AgendaRange } from "../chatgpt/actions";
import { overrideIdsMovedInto } from "../events/overrides";
import type { SectionsConfig } from "./sections";
import { omittedLabels, withOmitted } from "./tools";

const TASK_COLUMNS = "id, title, notes, date, time, duration_min, due_date, window_start, attention, status, completed_at, original_date, created_at, deleted_at";
const EVENT_COLUMNS =
  "id, title, notes, location, start_at, end_at, all_day, start_date, end_date, tz, rrule, area_id, attention, source, kind, gcal_calendar_id, gcal_event_id, gcal_etag, icloud_calendar_id, icloud_href, icloud_etag, lesson, is_private, deleted_at, created_at, updated_at";

function check<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

/** L'agenda del periodo, con le sole sezioni consentite (Attività, Eventi). */
export async function readAgenda(db: SupabaseClient, owner: string, tz: string, today: string, range: AgendaRange, cfg: SectionsConfig): Promise<object> {
  const { from, to } = range;
  const tasks = cfg.tasks.read ? await readTasks(db, owner, today, range) : [];
  const events = cfg.events.read ? await readEvents(db, owner, range) : { events: [], exceptions: [], overrides: [], occurrenceOverrides: [] };
  const agenda = buildAgenda({ from, to }, today, tz, tasks, events.events, events.exceptions, events.overrides, events.occurrenceOverrides);
  return withOmitted(agenda, omittedLabels(cfg, ["tasks", "events"]));
}

async function readTasks(db: SupabaseClient, owner: string, today: string, { from, to }: AgendaRange) {
  const q = () => db.from("tasks").select(TASK_COLUMNS).eq("owner_id", owner).eq("is_private", false).is("deleted_at", null);
  const [inRange, open] = await Promise.all([
    q().gte("date", from).lte("date", to).limit(1000),
    // Rimaste indietro e nel periodo: le aperte senza giorno o di un giorno passato.
    q().eq("status", "open").or(`date.is.null,date.lt.${today}`).limit(500),
  ]);
  return [...new Map([...check(inRange), ...check(open)].map((t) => [t.id, t])).values()];
}

async function readEvents(db: SupabaseClient, owner: string, { from, to }: AgendaRange) {
  // Un margine di un giorno per i fusi; gli eventi su più giorni iniziati prima si prendono dalla fine.
  const s = new Date(new Date(`${from}T00:00:00Z`).getTime() - 86_400_000).toISOString();
  const e = new Date(new Date(`${to}T00:00:00Z`).getTime() + 2 * 86_400_000).toISOString();
  const events = check(
    await db
      .from("events")
      .select(EVENT_COLUMNS)
      .eq("owner_id", owner)
      .eq("is_private", false)
      .is("deleted_at", null)
      .or(`rrule.not.is.null,and(start_at.lt.${e},or(end_at.gt.${s},start_at.gte.${s})),and(start_date.lte.${to},or(end_date.gte.${from},start_date.gte.${from}))`)
      .limit(2000),
  );
  const overrides = check(
    await db.from("event_overrides").select("id, event_id, changed, title, notes, location, start_at, end_at, area_id, attention, base_etag, updated_at, hidden").eq("owner_id", owner),
  );
  const moved = overrideIdsMovedInto(overrides, new Set(events.map((ev) => ev.id)), s, e);
  if (moved.length) {
    events.push(...check(await db.from("events").select(EVENT_COLUMNS).eq("owner_id", owner).eq("is_private", false).is("deleted_at", null).in("id", moved)));
  }
  const occurrenceOverrides = check(
    await db.from("event_occurrence_overrides").select("id, event_id, original_start, new_start_at, new_end_at, base_etag, updated_at, hidden").eq("owner_id", owner),
  );
  const recurring = events.filter((ev) => ev.rrule).map((ev) => ev.id);
  const exceptions = recurring.length
    ? check(await db.from("event_exceptions").select("id, event_id, original_start, cancelled, new_start_at, new_end_at").eq("owner_id", owner).in("event_id", recurring))
    : [];
  return { events, exceptions, overrides, occurrenceOverrides };
}

/** La Spesa e la Wishlist, con le sole sezioni consentite. */
export async function readLists(db: SupabaseClient, owner: string, cfg: SectionsConfig): Promise<object> {
  const [shopping, wishlist] = await Promise.all([
    cfg.shopping.read
      ? db.from("shopping_items").select("name, quantity, department, urgent").eq("owner_id", owner).eq("checked", false).is("deleted_at", null).order("created_at")
      : Promise.resolve({ data: [], error: null }),
    cfg.wishlist.read
      ? db
          .from("wishlist_items")
          .select("name, brand, category, price_amount, price_currency, price_is_estimate, interest, url")
          .eq("owner_id", owner)
          .eq("status", "wanted")
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);
  return withOmitted(buildLists(check(shopping as never), check(wishlist as never)), omittedLabels(cfg, ["shopping", "wishlist"]));
}

/** I pasti del periodo (da `from` a `to`, al massimo 14 giorni). */
export async function readMeals(db: SupabaseClient, owner: string, range: AgendaRange): Promise<object> {
  const rows = check(
    await db.from("meal_plans").select("date, slot, name, prep_mode, eaten_out, prepared").eq("owner_id", owner).gte("date", range.from).lte("date", range.to).order("date"),
  ) as { date: string; slot: string; name: string; prep_mode: string; eaten_out: boolean; prepared: boolean }[];
  return { from: range.from, to: range.to, meals: rows.map((m) => ({ date: m.date, slot: m.slot, name: m.eaten_out && !m.name ? "(mangiato fuori)" : m.name, ready: m.prep_mode === "ready", prepared: m.prepared, eaten_out: m.eaten_out })) };
}

/** Film da vedere e ultimi visti: solo le liste di chi usa l'app. */
export async function readMovies(db: SupabaseClient, owner: string): Promise<object> {
  const rows = check(
    await db.from("movies").select("title, year, genres, status, watched_at, rating, liked, cinema").eq("owner_id", owner).order("created_at", { ascending: false }).limit(300),
  ) as { title: string; year: number | null; genres: string[]; status: string; watched_at: string | null; rating: number | null; liked: string[]; cinema: boolean }[];
  return {
    to_watch: rows.filter((m) => m.status === "to_watch").map((m) => ({ title: m.title, year: m.year, genres: m.genres, cinema: m.cinema })),
    watched: rows
      .filter((m) => m.status === "watched")
      .sort((a, b) => (b.watched_at ?? "").localeCompare(a.watched_at ?? ""))
      .slice(0, 30)
      .map((m) => ({ title: m.title, year: m.year, watched_at: m.watched_at, rating: m.rating, liked: m.liked })),
  };
}

/** Capi, outfit e pianificazioni in testo: nessuna foto né percorso di immagine. */
export async function readWardrobe(db: SupabaseClient, owner: string, today: string): Promise<object> {
  const [items, outfits, plans] = await Promise.all([
    db.from("wardrobe_items").select("id, name, category, subcategory, colors, seasons, styles, occasions, brand, warmth, status, favorite").eq("owner_id", owner).is("deleted_at", null).limit(400),
    db.from("outfits").select("id, name, item_ids, occasions, favorite").eq("owner_id", owner).is("deleted_at", null).limit(100),
    db.from("outfit_plans").select("date, label, outfit_id, item_ids").eq("owner_id", owner).gte("date", today).order("date").limit(60),
  ]);
  return { items: check(items), outfits: check(outfits), planned: check(plans) };
}

/** Controlli per le proposte di pasti, film e outfit (solo letture, per non duplicare e per usare id veri). */
export async function readProposalContext(db: SupabaseClient, owner: string, tool: string, today: string) {
  if (tool === "propose_meal") {
    const rows = check(await db.from("meal_plans").select("date, slot").eq("owner_id", owner).gte("date", today)) as { date: string; slot: string }[];
    return { existingMeals: rows };
  }
  if (tool === "propose_movie") {
    const rows = check(await db.from("movies").select("title, year").eq("owner_id", owner).limit(1000)) as { title: string; year: number | null }[];
    return { existingMovies: rows };
  }
  if (tool === "propose_outfit") {
    const rows = check(await db.from("wardrobe_items").select("id, name, category").eq("owner_id", owner).is("deleted_at", null).limit(1000)) as { id: string; name: string | null; category: string }[];
    return { wardrobe: rows };
  }
  return {};
}

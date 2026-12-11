import { formatDuration, shortDate, type LocalDate } from "../dates/local";
import type { EventRow, Movie } from "../supabase/types";

/**
 * Film (D78). Logica pura: titoli, locandine, liste «Da vedere» e «Visti», «Stasera cosa guardiamo?»
 * e la domanda «Avete visto …?» dopo una Serata film (con D70: chiedere, non decidere).
 */

/** Il film come arriva da TMDB (Edge Function `tmdb`) o come lo si scrive a mano. */
export type MovieDraft = Pick<
  Movie,
  | "tmdb_id"
  | "title"
  | "original_title"
  | "year"
  | "poster_path"
  | "overview"
  | "runtime_min"
  | "genres"
> &
  Partial<Pick<Movie, "release_date">>;

export const MAX_TITLE = 200;

/** Locandina di TMDB nella larghezza voluta; null se manca. Il percorso viene sempre da TMDB (vincolo sul database). */
export function posterUrl(
  path: string | null | undefined,
  width: 92 | 154 | 185 | 342 | 500 = 154,
): string | null {
  if (!path || !/^\/[A-Za-z0-9._-]+$/.test(path)) return null;
  return `https://image.tmdb.org/t/p/w${width}${path}`;
}

/** «2021 · 2 h 10 · Fantascienza, Dramma» — solo ciò che si sa. */
export function movieDetails(
  m: Pick<Movie, "year" | "runtime_min" | "genres">,
  maxGenres = 2,
): string {
  const parts: string[] = [];
  if (m.year) parts.push(String(m.year));
  if (m.runtime_min) parts.push(formatDuration(m.runtime_min));
  if (m.genres.length > 0) parts.push(m.genres.slice(0, maxGenres).join(", "));
  return parts.join(" · ");
}

/** Il titolo con l'anno, per distinguere i remake: «Dune (2021)». */
export function titleWithYear(m: Pick<Movie, "title" | "year">): string {
  return m.year ? `${m.title} (${m.year})` : m.title;
}

/** Controlla il titolo scritto a mano: null se va bene, altrimenti cosa dire. */
export function titleProblem(raw: string): string | null {
  const title = raw.trim();
  if (!title) return "Scrivi il titolo del film.";
  if (title.length > MAX_TITLE) return `Al massimo ${MAX_TITLE} caratteri.`;
  return null;
}

/** Un film scritto a mano, senza dati di TMDB. */
export function manualDraft(title: string): MovieDraft {
  return {
    tmdb_id: null,
    title: title.trim(),
    original_title: null,
    year: null,
    poster_path: null,
    overview: null,
    runtime_min: null,
    genres: [],
  };
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Il film già in lista che coincide con quello che si sta aggiungendo (stesso TMDB, o stesso titolo e anno). */
export function findDuplicate(
  movies: readonly Movie[],
  listId: string,
  draft: Pick<MovieDraft, "tmdb_id" | "title" | "year">,
): Movie | null {
  const inList = movies.filter((m) => m.list_id === listId);
  if (draft.tmdb_id !== null) {
    const byId = inList.find((m) => m.tmdb_id === draft.tmdb_id);
    if (byId) return byId;
  }
  const title = norm(draft.title);
  return (
    inList.find(
      (m) =>
        norm(m.title) === title &&
        (m.year === draft.year || m.year === null || draft.year === null),
    ) ?? null
  );
}

const collator = new Intl.Collator("it", { sensitivity: "base" });

export type MovieView = "to_watch" | "watched";

/** I film di una lista in una vista: i da vedere dal più vecchio, i visti dall'ultimo visto. */
export function moviesIn(
  movies: readonly Movie[],
  listId: string,
  view: MovieView,
): Movie[] {
  const rows = movies.filter((m) => m.list_id === listId && m.status === view);
  if (view === "to_watch")
    return rows.sort(
      (a, b) =>
        a.created_at.localeCompare(b.created_at) ||
        collator.compare(a.title, b.title),
    );
  return rows.sort(
    (a, b) =>
      (b.watched_at ?? "").localeCompare(a.watched_at ?? "") ||
      collator.compare(a.title, b.title),
  );
}

/** «Visto il 3 dic · da Ada · 8/10»: il «da» solo in una lista condivisa, il voto solo se c'è. */
export function watchedLabel(
  m: Pick<Movie, "status" | "watched_at"> & { rating?: number | null },
  by: string | null,
): string {
  if (m.status !== "watched") return "";
  const when = m.watched_at ? `Visto il ${shortDate(m.watched_at)}` : "Visto";
  const parts = [when];
  if (by) parts.push(`da ${by}`);
  const rating = ratingLabel(m.rating);
  if (rating) parts.push(rating);
  return parts.join(" · ");
}

/** I voti interi tra cui scegliere, da 1 a 10. */
export const RATINGS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** Un voto valido: da 1 a 10, a passi di mezzo punto. */
export function isRating(n: unknown): n is number {
  return (
    typeof n === "number" &&
    Number.isFinite(n) &&
    n >= 1 &&
    n <= 10 &&
    Number.isInteger(n * 2)
  );
}

/** «8/10» o «8,5/10»; vuoto se non c'è un voto valido. */
export function ratingLabel(rating: number | null | undefined): string {
  return isRating(rating) ? `${String(rating).replace(".", ",")}/10` : "";
}

/** Il voto ha il mezzo punto (7,5; mai 10,5). */
export const hasHalf = (rating: number | null | undefined): boolean =>
  isRating(rating) && rating % 1 !== 0;

/**
 * Il voto dopo un tocco sul numero intero `tapped`: toccando il numero già dato lo si toglie; toccandone un altro si
 * passa a quello, tenendo il mezzo punto se c'era.
 */
export function nextRating(
  current: number | null | undefined,
  tapped: number,
): number | null {
  const now = isRating(current) ? current : null;
  if (!isRating(tapped) || tapped % 1 !== 0) return now;
  if (now !== null && Math.floor(now) === tapped) return null;
  return hasHalf(now) && tapped < 10 ? tapped + 0.5 : tapped;
}

/** Aggiunge o toglie il mezzo punto al voto dato; senza voto, o a 10, non cambia niente. */
export function toggleHalf(current: number | null | undefined): number | null {
  if (!isRating(current)) return null;
  if (hasHalf(current)) return Math.floor(current);
  return current < 10 ? current + 0.5 : current;
}

// ---------------------------------------------------------------------------
// Cosa è piaciuto
// ---------------------------------------------------------------------------

/** Le voci tra cui scegliere (le stesse chiavi del vincolo sul database). */
export const LIKES = [
  { key: "regia", label: "Regia" },
  { key: "recitazione", label: "Recitazione" },
  { key: "fotografia", label: "Fotografia" },
  { key: "dialoghi", label: "Dialoghi" },
  { key: "sceneggiatura", label: "Sceneggiatura" },
  { key: "colonna_sonora", label: "Colonna sonora" },
  { key: "montaggio", label: "Montaggio" },
  { key: "effetti", label: "Effetti" },
  { key: "ambientazione", label: "Ambientazione" },
  { key: "costumi", label: "Costumi" },
  { key: "finale", label: "Finale" },
  { key: "ritmo", label: "Ritmo" },
  { key: "emozioni", label: "Emozioni" },
  { key: "originalita", label: "Originalità" },
] as const;

const LIKE_KEYS: ReadonlySet<string> = new Set(LIKES.map((l) => l.key));

/** Solo le voci note, senza doppioni, nell'ordine di `LIKES`. */
export function cleanLikes(liked: readonly string[] | null | undefined): string[] {
  const set = new Set(liked ?? []);
  return LIKES.filter((l) => set.has(l.key)).map((l) => l.key);
}

/** Aggiunge la voce se manca, la toglie se c'è; ignora le voci sconosciute. */
export function toggleLike(
  liked: readonly string[] | null | undefined,
  key: string,
): string[] {
  const current = cleanLikes(liked);
  if (!LIKE_KEYS.has(key)) return current;
  return cleanLikes(
    current.includes(key) ? current.filter((k) => k !== key) : [...current, key],
  );
}

/** «Regia, fotografia e finale» — le voci scelte, in minuscolo dopo la prima; vuoto se nessuna. */
export function likesLabel(liked: readonly string[] | null | undefined): string {
  const labels = cleanLikes(liked).map(
    (k) => LIKES.find((l) => l.key === k)!.label,
  );
  if (labels.length === 0) return "";
  const lower = labels.map((l, i) => (i === 0 ? l : l.toLowerCase()));
  return lower.length === 1
    ? lower[0]
    : `${lower.slice(0, -1).join(", ")} e ${lower[lower.length - 1]}`;
}

// ---------------------------------------------------------------------------
// Stasera cosa guardiamo?
// ---------------------------------------------------------------------------

export type TonightFilter = {
  /** Durata massima in minuti; i film senza durata nota restano. */
  maxMinutes: number | null;
  genre: string | null;
};

export const NO_FILTER: TonightFilter = { maxMinutes: null, genre: null };

/** Le durate tra cui scegliere: «fino a 90 minuti», «fino a 2 ore». */
export const DURATION_CHOICES: { label: string; minutes: number }[] = [
  { label: "Fino a 90 min", minutes: 90 },
  { label: "Fino a 2 h", minutes: 120 },
  { label: "Fino a 2 h 30", minutes: 150 },
];

/** I film da vedere che rispettano i filtri. */
export function candidates(
  toWatch: readonly Movie[],
  filter: TonightFilter,
): Movie[] {
  return toWatch.filter(
    (m) =>
      m.status === "to_watch" &&
      (filter.maxMinutes === null ||
        m.runtime_min === null ||
        m.runtime_min <= filter.maxMinutes) &&
      (filter.genre === null || m.genres.includes(filter.genre)),
  );
}

/** I generi presenti tra i film da vedere, in ordine alfabetico. */
export function genresOf(toWatch: readonly Movie[]): string[] {
  return [
    ...new Set(
      toWatch.filter((m) => m.status === "to_watch").flatMap((m) => m.genres),
    ),
  ].sort(collator.compare);
}

/**
 * Un film a caso tra quelli che vanno bene, evitando quelli già proposti in questa serata (`seen`):
 * quando sono finiti ricomincia da capo, tranne l'ultimo proposto. `random` è un numero in [0, 1).
 */
export function pickTonight(
  toWatch: readonly Movie[],
  filter: TonightFilter,
  seen: readonly string[],
  random: number,
): Movie | null {
  const all = candidates(toWatch, filter);
  if (all.length === 0) return null;
  let pool = all.filter((m) => !seen.includes(m.id));
  if (pool.length === 0)
    pool =
      all.length > 1 ? all.filter((m) => m.id !== seen[seen.length - 1]) : all;
  const index = Math.min(pool.length - 1, Math.floor(random * pool.length));
  return pool[index];
}

// ---------------------------------------------------------------------------
// Serata film
// ---------------------------------------------------------------------------

/** Titolo dell'evento creato dalla scheda di un film. */
export const eveningTitle = (title: string) => `Serata film: ${title}`;

/** Ore dopo l'inizio, senza fine, oltre le quali si può chiedere «Avete visto …?». */
const DEFAULT_EVENING_HOURS = 4;

/** Chiave della risposta alla domanda: «No» non torna (D70). */
export const seenQuestionKey = (movieId: string) => `movie-seen:${movieId}`;

export type SeenQuestion = { movie: Movie; event: EventRow };

/**
 * I film di cui chiedere «Avete visto …?»: ancora «da vedere», con una Serata film già finita e senza risposta.
 * Un evento eliminato non chiede niente. Niente viene segnato da solo.
 */
export function seenQuestions(
  movies: readonly Movie[],
  events: readonly EventRow[],
  answered: ReadonlySet<string>,
  now: Date,
  today: LocalDate,
): SeenQuestion[] {
  const byId = new Map(
    events.filter((e) => !e.deleted_at).map((e) => [e.id, e]),
  );
  const out: SeenQuestion[] = [];
  for (const movie of movies) {
    if (
      movie.status !== "to_watch" ||
      !movie.event_id ||
      answered.has(seenQuestionKey(movie.id))
    )
      continue;
    const event = byId.get(movie.event_id);
    if (!event || !eventIsOver(event, now, today)) continue;
    out.push({ movie, event });
  }
  return out.sort((a, b) => a.movie.title.localeCompare(b.movie.title, "it"));
}

function eventIsOver(
  e: Pick<
    EventRow,
    "all_day" | "start_at" | "end_at" | "start_date" | "end_date"
  >,
  now: Date,
  today: LocalDate,
): boolean {
  if (e.all_day) {
    const last = e.end_date ?? e.start_date;
    return last !== null && last < today;
  }
  if (e.end_at) return new Date(e.end_at).getTime() <= now.getTime();
  if (!e.start_at) return false;
  return (
    new Date(e.start_at).getTime() + DEFAULT_EVENING_HOURS * 3_600_000 <=
    now.getTime()
  );
}

/** Un numero casuale in [0, 1) per `pickTonight`; separato per tenere i componenti puri e i test deterministici. */
export function randomUnit(): number {
  return Math.random();
}

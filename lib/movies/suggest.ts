import type { Movie } from "../supabase/types";
import { movieDetails, type MovieDraft } from "./movies";

/**
 * «Suggeriscimi un film» (D80). Logica pura: umori, filtri, gusti ricavati dai film visti, punteggio dei
 * suggerimenti e motivo di ciascuno. La rete (TMDB) sta nella Edge Function `tmdb`; qui niente I/O.
 */

// ---------------------------------------------------------------------------
// Generi di TMDB
// ---------------------------------------------------------------------------

/** Numeri dei generi di TMDB con il nome in italiano (lingua `it-IT`, come li salva la scheda del film). */
export const GENRES: Record<number, string> = {
  28: "Azione",
  12: "Avventura",
  16: "Animazione",
  35: "Commedia",
  80: "Crime",
  99: "Documentario",
  18: "Dramma",
  10751: "Famiglia",
  14: "Fantasy",
  36: "Storia",
  27: "Horror",
  10402: "Musica",
  9648: "Mistero",
  10749: "Romance",
  878: "Fantascienza",
  10770: "Film TV",
  53: "Thriller",
  10752: "Guerra",
  37: "Western",
};

/** Altri nomi con cui TMDB può dare lo stesso genere. */
const ALIASES: Record<string, number> = { fantastico: 14, poliziesco: 80, giallo: 9648, romantico: 10749, "fantascienza e fantasy": 878, storico: 36 };

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim();

const BY_NAME = new Map<string, number>([...Object.entries(GENRES).map(([id, name]) => [norm(name), Number(id)] as const), ...Object.entries(ALIASES).map(([n, id]) => [norm(n), id] as const)]);

/** Il numero del genere dato il nome salvato nel film; null se non lo si riconosce (quel genere non conta). */
export function genreId(name: string): number | null {
  return BY_NAME.get(norm(name)) ?? null;
}

export const genreName = (id: number): string | null => GENRES[id] ?? null;

// ---------------------------------------------------------------------------
// Come ti senti
// ---------------------------------------------------------------------------

export type Mood = { id: string; label: string; genres: number[] };

/** Gli umori tra cui scegliere, ciascuno con i generi che di solito ci stanno bene. */
export const MOODS: Mood[] = [
  { id: "laugh", label: "Voglia di ridere", genres: [35] },
  { id: "cheer", label: "Tirarmi su", genres: [35, 10751, 16, 10402] },
  { id: "feel", label: "Emozionarmi", genres: [18, 10749, 10402] },
  { id: "thrill", label: "Adrenalina", genres: [28, 12, 53] },
  { id: "scare", label: "Un po’ di paura", genres: [27, 53, 9648] },
  { id: "escape", label: "Evadere", genres: [14, 878, 12, 16] },
  { id: "think", label: "Pensarci su", genres: [9648, 878, 99, 36, 18] },
  { id: "romance", label: "Romantico", genres: [10749] },
  { id: "family", label: "In famiglia", genres: [10751, 16] },
];

export const moodById = (id: string | null): Mood | null => MOODS.find((m) => m.id === id) ?? null;

// ---------------------------------------------------------------------------
// Filtri
// ---------------------------------------------------------------------------

export type Era = "recent" | "classic";

export const ERAS: { id: Era; label: string }[] = [
  { id: "recent", label: "Recenti" },
  { id: "classic", label: "Classici" },
];

/** «Recenti»: dall'anno indicato in poi (gli ultimi dieci). «Classici»: fino al 1999. */
export const RECENT_YEARS = 10;
export const CLASSIC_UNTIL = 1999;

export type Criteria = {
  mood: string | null;
  /** Durata massima in minuti; null = qualsiasi. */
  maxMinutes: number | null;
  era: Era | null;
  /** Solo film in abbonamento su una piattaforma in Italia (vale per i film nuovi, non per la tua lista). */
  streaming: boolean;
  /** Tieni conto dei film già visti. */
  useTaste: boolean;
};

export const NO_CRITERIA: Criteria = { mood: null, maxMinutes: null, era: null, streaming: false, useTaste: true };

export const SUGGEST_DURATIONS: { label: string; minutes: number }[] = [
  { label: "Fino a 90 min", minutes: 90 },
  { label: "Fino a 2 h", minutes: 120 },
  { label: "Fino a 2 h 30", minutes: 150 },
];

/** Vero se un anno rispetta l'epoca; un anno ignoto passa. */
export function eraAllows(era: Era | null, year: number | null, thisYear: number): boolean {
  if (era === null || year === null) return true;
  return era === "recent" ? year >= thisYear - RECENT_YEARS : year <= CLASSIC_UNTIL;
}

// ---------------------------------------------------------------------------
// Gusti
// ---------------------------------------------------------------------------

export type Taste = {
  /** Generi più frequenti tra i film visti, dal più amato. */
  genres: number[];
  /** Quanti film visti sono serviti a ricavarli. */
  basedOn: number;
};

export const NO_TASTE: Taste = { genres: [], basedOn: 0 };

/** Quanti film visti, i più recenti, contano per i gusti, e quanti generi si tengono. */
const TASTE_WINDOW = 30;
const TASTE_GENRES = 3;
/** Sotto questo numero di film visti i gusti non si dichiarano: sarebbero un caso. */
export const MIN_FOR_TASTE = 3;

/** I generi preferiti dai film visti: i più recenti pesano un po' di più. Meno di tre film visti → nessun gusto. */
export function tasteOf(movies: readonly Pick<Movie, "status" | "watched_at" | "genres">[]): Taste {
  const watched = movies
    .filter((m) => m.status === "watched")
    .sort((a, b) => (b.watched_at ?? "").localeCompare(a.watched_at ?? ""))
    .slice(0, TASTE_WINDOW);
  if (watched.length < MIN_FOR_TASTE) return NO_TASTE;
  const score = new Map<number, number>();
  watched.forEach((m, i) => {
    const weight = 1 + (watched.length - i) / watched.length; // da 2 (il più recente) a poco più di 1
    for (const g of new Set(m.genres.map(genreId))) if (g !== null) score.set(g, (score.get(g) ?? 0) + weight);
  });
  const genres = [...score.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, TASTE_GENRES)
    .map(([id]) => id);
  return { genres, basedOn: watched.length };
}

/** «Commedia, Dramma e Thriller». */
export function listNames(ids: readonly number[]): string {
  const names = ids.map(genreName).filter((n): n is string => n !== null);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}

// ---------------------------------------------------------------------------
// Cosa chiedere a TMDB
// ---------------------------------------------------------------------------

export type DiscoverRequest = {
  /** Almeno uno di questi generi (O). Vuoto = qualsiasi. */
  genres: number[];
  maxMinutes: number | null;
  /** Dall'anno (compreso). */
  yearFrom: number | null;
  /** Fino all'anno (compreso). */
  yearTo: number | null;
  streaming: boolean;
  /** Film da cui partire per i consigli «simili a …». */
  seeds: number[];
  /** Film già in lista o visti: non si riproporranno. */
  exclude: number[];
  /** Pagina dei risultati, per «Altre idee» (da 1). */
  page: number;
};

export const MAX_PAGE = 5;

/**
 * I generi da chiedere: quelli dell'umore; senza umore, i gusti (se si usano); altrimenti nessuno.
 * Con un umore i gusti non restringono, contano nel punteggio.
 */
export function genresToAsk(criteria: Criteria, taste: Taste): number[] {
  const mood = moodById(criteria.mood);
  if (mood) return mood.genres;
  return criteria.useTaste ? taste.genres : [];
}

export function discoverRequest(criteria: Criteria, taste: Taste, seeds: number[], exclude: number[], page: number, thisYear: number): DiscoverRequest {
  return {
    genres: genresToAsk(criteria, taste),
    maxMinutes: criteria.maxMinutes,
    yearFrom: criteria.era === "recent" ? thisYear - RECENT_YEARS : null,
    yearTo: criteria.era === "classic" ? CLASSIC_UNTIL : null,
    streaming: criteria.streaming,
    // I consigli «simili a …» non sanno di durata né di piattaforma: con quei filtri si lasciano.
    seeds: criteria.useTaste && criteria.maxMinutes === null && !criteria.streaming ? seeds : [],
    exclude,
    page: Math.min(Math.max(1, Math.floor(page)), MAX_PAGE),
  };
}

// ---------------------------------------------------------------------------
// Dalla tua lista
// ---------------------------------------------------------------------------

export type Suggestion = {
  /** Un film già in lista (id della riga) o uno nuovo da TMDB (null). */
  movie: Movie | null;
  draft: MovieDraft;
  genreIds: number[];
  rating: number | null;
  /** Il film visto da cui viene il consiglio, se è un «simile a …». */
  because: number | null;
  score: number;
};

const MOOD_WEIGHT = 3;
const TASTE_BONUS = 2;
const SIMILAR_BONUS = 2;

function overlap(a: readonly number[], b: readonly number[]): number {
  return a.filter((x) => b.includes(x)).length;
}

/**
 * Tra i film da vedere, quelli che vanno bene per umore e filtri, dal più adatto.
 * Un film senza generi, durata o anno non viene scartato per ciò che non si sa.
 * Il filtro «in streaming» non si applica: la lista non sa dove si vede un film.
 */
export function fromList(toWatch: readonly Movie[], criteria: Criteria, taste: Taste, thisYear: number): Suggestion[] {
  const mood = moodById(criteria.mood);
  const out: Suggestion[] = [];
  for (const m of toWatch) {
    if (m.status !== "to_watch") continue;
    if (criteria.maxMinutes !== null && m.runtime_min !== null && m.runtime_min > criteria.maxMinutes) continue;
    if (!eraAllows(criteria.era, m.year, thisYear)) continue;
    const ids = m.genres.map(genreId).filter((g): g is number => g !== null);
    if (mood && ids.length > 0 && overlap(ids, mood.genres) === 0) continue;
    const score = (mood ? overlap(ids, mood.genres) * MOOD_WEIGHT : 0) + (criteria.useTaste ? overlap(ids, taste.genres) * TASTE_BONUS : 0);
    out.push({ movie: m, draft: m, genreIds: ids, rating: null, because: null, score });
  }
  return out.sort((a, b) => b.score - a.score || a.draft.title.localeCompare(b.draft.title, "it"));
}

// ---------------------------------------------------------------------------
// Film nuovi da TMDB
// ---------------------------------------------------------------------------

/** Un risultato di TMDB come lo dà la Edge Function (già ripulito e letto da `parseSuggestions`). */
export type Discovered = {
  draft: MovieDraft;
  genreIds: number[];
  rating: number | null;
  because: number | null;
};

/**
 * I film nuovi in ordine di adeguatezza: umore (peso maggiore), gusti, «simile a un film visto», poi il voto
 * del pubblico a parità. Chi è già in lista o è stato visto non compare. Mantiene l'ordine di arrivo a parità.
 */
export function rank(found: readonly Discovered[], criteria: Criteria, taste: Taste, owned: ReadonlySet<number>): Suggestion[] {
  const mood = moodById(criteria.mood);
  const seen = new Set<number>();
  const out: Suggestion[] = [];
  for (const f of found) {
    const id = f.draft.tmdb_id;
    if (id === null || owned.has(id) || seen.has(id)) continue;
    seen.add(id);
    const score =
      (mood ? overlap(f.genreIds, mood.genres) * MOOD_WEIGHT : 0) +
      (criteria.useTaste ? overlap(f.genreIds, taste.genres) * TASTE_BONUS + (f.because !== null ? SIMILAR_BONUS : 0) : 0) +
      (f.rating ?? 0) / 10;
    out.push({ movie: null, draft: f.draft, genreIds: f.genreIds, rating: f.rating, because: f.because, score });
  }
  return out.map((s, i) => ({ s, i })).sort((a, b) => b.s.score - a.s.score || a.i - b.i).map(({ s }) => s);
}

/**
 * Perché lo si propone, in una riga: «Simile a Perfect Days», altrimenti i generi in comune con l'umore o con i gusti.
 * `titleOf` dà il titolo di un film visto dal suo numero TMDB.
 */
export function reasonFor(s: Pick<Suggestion, "genreIds" | "because" | "movie">, criteria: Criteria, taste: Taste, titleOf: (tmdbId: number) => string | null): string {
  const mood = moodById(criteria.mood);
  const parts: string[] = [];
  if (s.movie) parts.push("È nella tua lista");
  const like = s.because !== null ? titleOf(s.because) : null;
  if (like) parts.push(`Simile a «${like}»`);
  const inMood = mood ? s.genreIds.filter((g) => mood.genres.includes(g)) : [];
  if (inMood.length > 0) parts.push(`${listNames(inMood.slice(0, 2))}: ${mood!.label.toLowerCase()}`);
  else if (!like && criteria.useTaste) {
    const liked = s.genreIds.filter((g) => taste.genres.includes(g));
    if (liked.length > 0) parts.push(`Ti piacciono ${listNames(liked.slice(0, 2)).toLowerCase()}`);
  }
  return parts.join(" · ");
}

/** La riga sotto il titolo: durata e generi se si sanno (film in lista), altrimenti anno e voto. */
export function suggestionDetails(s: Pick<Suggestion, "draft" | "genreIds" | "rating">): string {
  if (s.draft.runtime_min !== null || s.draft.genres.length > 0) return movieDetails(s.draft);
  const parts: string[] = [];
  if (s.draft.year) parts.push(String(s.draft.year));
  const names = s.genreIds.map(genreName).filter((n): n is string => n !== null);
  if (names.length > 0) parts.push(names.slice(0, 2).join(", "));
  if (s.rating !== null) parts.push(`${s.rating.toFixed(1).replace(".", ",")}/10`);
  return parts.join(" · ");
}

/** I numeri TMDB da non riproporre: tutto ciò che è già in lista o visto, i più recenti per primi (la funzione ne tiene 500). */
export function ownedIds(movies: readonly Pick<Movie, "tmdb_id" | "created_at">[]): number[] {
  return movies
    .filter((m): m is Pick<Movie, "tmdb_id" | "created_at"> & { tmdb_id: number } => m.tmdb_id !== null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((m) => m.tmdb_id);
}

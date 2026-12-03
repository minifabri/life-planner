import type { MovieDraft } from "./movies";
import type { Discovered } from "./suggest";

/**
 * Le risposte della Edge Function `tmdb` (D78), lette con cautela: il client non si fida della forma dei dati
 * e butta ciò che non quadra. Puro, senza rete.
 */

export type SearchResult = Pick<
  MovieDraft,
  "title" | "original_title" | "year" | "poster_path" | "overview"
> & { id: number };

export type Provider = { name: string; logo_path: string | null };
export type Providers = {
  flatrate: Provider[];
  rent: Provider[];
  buy: Provider[];
  link: string | null;
};
export const NO_PROVIDERS: Providers = {
  flatrate: [],
  rent: [],
  buy: [],
  link: null,
};

export type MovieInfo = {
  draft: MovieDraft;
  providers: Providers;
  inTheaters: boolean;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v : null;
const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) ? v : null;

const dateOnly = (v: unknown): string | null =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;

export function parseResults(value: unknown): SearchResult[] {
  if (!Array.isArray(value)) return [];
  const out: SearchResult[] = [];
  for (const r of value) {
    if (!isObject(r)) continue;
    const id = int(r.id);
    const title = str(r.title);
    if (id === null || id <= 0 || !title) continue;
    out.push({
      id,
      title,
      original_title: str(r.original_title),
      year: int(r.year),
      poster_path: str(r.poster_path),
      overview: str(r.overview),
    });
  }
  return out;
}

/** Il film da aggiungere, anche solo con ciò che si sa dalla ricerca (durata e generi mancano). */
export function draftFromResult(r: SearchResult): MovieDraft {
  return {
    tmdb_id: r.id,
    title: r.title,
    original_title: r.original_title,
    year: r.year,
    poster_path: r.poster_path,
    overview: r.overview,
    runtime_min: null,
    genres: [],
  };
}

function parseProviderList(value: unknown): Provider[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((p) =>
    isObject(p) && str(p.name)
      ? [{ name: p.name as string, logo_path: str(p.logo_path) }]
      : [],
  );
}

export function parseProviders(value: unknown): Providers {
  if (!isObject(value)) return NO_PROVIDERS;
  const link = str(value.link);
  return {
    flatrate: parseProviderList(value.flatrate),
    rent: parseProviderList(value.rent),
    buy: parseProviderList(value.buy),
    link: link?.startsWith("https://www.themoviedb.org/") ? link : null,
  };
}

/** La scheda completa di un film; null se la risposta non è valida. */
export function parseInfo(reply: unknown): MovieInfo | null {
  if (!isObject(reply) || !isObject(reply.movie)) return null;
  const m = reply.movie;
  const id = int(m.tmdb_id);
  const title = str(m.title);
  if (id === null || id <= 0 || !title) return null;
  const runtime = int(m.runtime_min);
  return {
    draft: {
      tmdb_id: id,
      title,
      original_title: str(m.original_title),
      year: int(m.year),
      poster_path: str(m.poster_path),
      overview: str(m.overview),
      runtime_min: runtime !== null && runtime > 0 ? runtime : null,
      genres: Array.isArray(m.genres)
        ? m.genres.filter((g): g is string => typeof g === "string")
        : [],
      release_date: dateOnly(m.release_date),
    },
    providers: parseProviders(reply.providers),
    inTheaters: reply.in_theaters === true,
  };
}

/** Un nome che unisce le piattaforme in abbonamento: «Netflix, Prime Video». */
export function providerNames(list: readonly Provider[], max = 4): string {
  const names = [...new Set(list.map((p) => p.name))];
  return names.length > max
    ? `${names.slice(0, max).join(", ")} e altre`
    : names.join(", ");
}

/** I film già in lista, per i suggerimenti: gli ultimi visti come punto di partenza, tutti da escludere. */
export function suggestionSeeds(
  movies: readonly {
    tmdb_id: number | null;
    status: string;
    watched_at: string | null;
  }[],
): { seeds: number[]; exclude: number[] } {
  const exclude = movies.flatMap((m) =>
    m.tmdb_id !== null ? [m.tmdb_id] : [],
  );
  const seeds = movies
    .filter((m) => m.status === "watched" && m.tmdb_id !== null)
    .sort((a, b) => (b.watched_at ?? "").localeCompare(a.watched_at ?? ""))
    .slice(0, 3)
    .map((m) => m.tmdb_id as number);
  return { seeds, exclude };
}

/** I film nuovi di «Suggeriscimi un film»: con generi, voto e, se vengono da un consiglio, il film visto di partenza. */
export function parseSuggestions(value: unknown): Discovered[] {
  if (!Array.isArray(value)) return [];
  const out: Discovered[] = [];
  for (const r of parseResults(value)) {
    const raw = (value as unknown[]).find((v) => isObject(v) && v.id === r.id) as Record<string, unknown>;
    const rating = typeof raw.rating === "number" && raw.rating >= 0 && raw.rating <= 10 ? Math.round(raw.rating * 10) / 10 : null;
    const because = int(raw.because);
    out.push({
      draft: draftFromResult(r),
      genreIds: Array.isArray(raw.genre_ids) ? raw.genre_ids.filter((g): g is number => int(g) !== null) : [],
      rating,
      because: because !== null && because > 0 ? because : null,
    });
  }
  return out;
}

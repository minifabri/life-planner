import { getSupabase } from "../supabase/client";
import { parseInfo, parseResults, parseSuggestions, type MovieInfo, type SearchResult } from "../movies/tmdb";
import type { Discovered, DiscoverRequest } from "../movies/suggest";

/**
 * TMDB passa dalla Edge Function `tmdb` (D78): il token sta in Vault e non arriva mai al client.
 * Serve la rete; senza, le funzioni lanciano e l'interfaccia lascia scrivere il titolo a mano.
 */
export class TmdbError extends Error {
  constructor(readonly reason: "not_configured" | "unavailable") {
    super(reason);
  }
}

async function call(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await getSupabase().functions.invoke<Record<string, unknown>>("tmdb", { body });
  if (error || !data) throw new TmdbError("unavailable");
  if (data.error === "not_configured") throw new TmdbError("not_configured");
  if (data.error) throw new TmdbError("unavailable");
  return data;
}

export async function searchMovies(query: string): Promise<SearchResult[]> {
  return parseResults((await call({ action: "search", query })).results);
}

/** La scheda completa (durata, generi, dove vederlo); null se TMDB non la dà. */
export async function fetchMovieInfo(id: number): Promise<MovieInfo | null> {
  return parseInfo(await call({ action: "details", id }));
}

export async function suggestMovies(seeds: number[], exclude: number[]): Promise<{ results: SearchResult[]; from: "recommendations" | "trending" }> {
  const data = await call({ action: "suggest", seeds, exclude });
  return { results: parseResults(data.results), from: data.from === "trending" ? "trending" : "recommendations" };
}

/** Film nuovi per «Suggeriscimi un film» (D79): genere, durata, epoca, streaming e consigli «simili a …». */
export async function discoverMovies(request: DiscoverRequest): Promise<Discovered[]> {
  return parseSuggestions((await call({ action: "discover", ...request })).results);
}

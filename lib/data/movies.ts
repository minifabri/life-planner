import { atLocalTime, type LocalDate } from "../dates/local";
import { uuidv7 } from "../ids";
import { eveningTitle, type MovieDraft } from "../movies/movies";
import { getSupabase } from "../supabase/client";
import type { Movie } from "../supabase/types";
import { commit, withPendingMovies } from "../sync/engine";
import { byId, type Op } from "../sync/ops";
import { createEvent, listId } from "./api";

/** Film (D78). Le modifiche ai film passano dalla outbox; le liste con un nome, come le sottoliste della Spesa, solo con la rete. */
export const MOVIES_KEY = ["movies"];

function check<T>(result: {
  data: T | null;
  error: { message: string } | null;
}): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

const COLUMNS =
  "id, owner_id, created_by, watched_by, list_id, tmdb_id, title, original_title, year, poster_path, overview, runtime_min, genres, status, watched_at, rating, liked, event_id, cinema, cinema_until, cinema_estimate, release_date, created_at, updated_at";

export async function fetchMovies(): Promise<Movie[]> {
  return withPendingMovies(
    check(
      await getSupabase().from("movies").select(COLUMNS).order("created_at"),
    ),
  );
}

/** L'id della lista Film principale, dalla cache: si trova anche senza rete. */
export function moviesListId(): Promise<string> {
  return listId("movies");
}

/** Aggiunge un film alla lista (di default la principale) e restituisce l'id. */
export async function addMovie(
  draft: MovieDraft,
  listIdOrNull?: string,
): Promise<string> {
  const id = uuidv7();
  await commit([
    {
      kind: "insert",
      table: "movies",
      row: { id, list_id: listIdOrNull ?? (await moviesListId()), ...draft },
    },
  ]);
  return id;
}

const watchedOps = (movie: Movie, patch: Partial<Movie>): Op[] => [
  {
    kind: "update",
    table: "movies",
    patch,
    where: byId(movie.id),
    snapshot: { ...movie, ...patch },
  },
];

/** Segna come visto (oggi, o il giorno dato). Restituisce la funzione che lo annulla. */
export async function markWatched(
  movie: Movie,
  day: LocalDate,
  me: string | null,
): Promise<() => Promise<void>> {
  await commit(
    watchedOps(movie, { status: "watched", watched_at: day, watched_by: me }),
  );
  return () =>
    commit(
      watchedOps(movie, {
        status: movie.status,
        watched_at: movie.watched_at,
        watched_by: movie.watched_by ?? null,
      }),
    );
}

/** Dà un voto da 1 a 10 a un film visto, o lo toglie (`null`). Restituisce la funzione che torna al voto di prima. */
export async function setRating(
  movie: Movie,
  rating: number | null,
): Promise<() => Promise<void>> {
  const before = movie.rating ?? null;
  await commit(watchedOps(movie, { rating }));
  return () => commit(watchedOps({ ...movie, rating }, { rating: before }));
}

/** Segna cosa è piaciuto di un film visto (l'elenco intero). Restituisce la funzione che torna a com'era. */
export async function setLiked(
  movie: Movie,
  liked: string[],
): Promise<() => Promise<void>> {
  const before = movie.liked ?? [];
  await commit(watchedOps(movie, { liked }));
  return () => commit(watchedOps({ ...movie, liked }, { liked: before }));
}

/** Rimette tra i film da vedere. Restituisce la funzione che torna a «visto». */
export async function markToWatch(movie: Movie): Promise<() => Promise<void>> {
  await commit(
    watchedOps(movie, {
      status: "to_watch",
      watched_at: null,
      watched_by: null,
      rating: null,
      liked: [],
    }),
  );
  return () =>
    commit(
      watchedOps(movie, {
        status: movie.status,
        watched_at: movie.watched_at,
        watched_by: movie.watched_by ?? null,
        rating: movie.rating ?? null,
        liked: movie.liked ?? [],
      }),
    );
}

/** Toglie un film dalla lista. Restituisce la funzione che lo rimette com'era. */
export async function removeMovie(movie: Movie): Promise<() => Promise<void>> {
  await commit([{ kind: "delete", table: "movies", where: byId(movie.id) }]);
  return () => commit([{ kind: "insert", table: "movies", row: { ...movie } }]);
}

export type EveningInput = {
  day: LocalDate;
  time: string;
  tz: string;
  areaId: string | null;
};

/** «Serata film»: un evento in calendario con il titolo del film, collegato alla sua scheda. */
export async function scheduleEvening(
  movie: Movie,
  input: EveningInput,
): Promise<string> {
  const start = atLocalTime(input.day, input.time, input.tz);
  const minutes = (movie.runtime_min ?? 120) + 30;
  const eventId = await createEvent({
    title: eveningTitle(movie.title),
    notes: null,
    location: null,
    start_at: start.toISOString(),
    end_at: new Date(start.getTime() + minutes * 60_000).toISOString(),
    all_day: false,
    start_date: null,
    end_date: null,
    tz: input.tz,
    rrule: null,
    area_id: input.areaId,
    attention: "low",
  });
  await commit([
    {
      kind: "update",
      table: "movies",
      patch: { event_id: eventId },
      where: byId(movie.id),
      snapshot: { ...movie, event_id: eventId },
    },
  ]);
  return eventId;
}

/** Toglie il collegamento alla serata (l'evento resta in calendario). */
export async function unlinkEvening(movie: Movie): Promise<void> {
  await commit([
    {
      kind: "update",
      table: "movies",
      patch: { event_id: null },
      where: byId(movie.id),
      snapshot: { ...movie, event_id: null },
    },
  ]);
}

/** Gli eventi delle serate, per la domanda «Avete visto …?» (anche passati da tempo). */
export async function fetchEveningEvents(ids: string[]) {
  if (ids.length === 0) return [];
  return check(
    await getSupabase()
      .from("events")
      .select(
        "id, title, start_at, end_at, all_day, start_date, end_date, tz, deleted_at",
      )
      .in("id", ids),
  );
}

/** Crea una lista con un nome dentro Film (D78). Serve la rete. */
export async function createMovieList(name: string): Promise<string> {
  const id = uuidv7();
  const { error } = await getSupabase()
    .from("lists")
    .insert({
      id,
      kind: "movies",
      name: name.trim(),
      parent_id: await moviesListId(),
    });
  if (error) throw new Error(error.message);
  return id;
}

export async function renameMovieList(id: string, name: string): Promise<void> {
  const { error } = await getSupabase()
    .from("lists")
    .update({ name: name.trim() })
    .eq("id", id)
    .eq("kind", "movies")
    .not("parent_id", "is", null);
  if (error) throw new Error(error.message);
}

/** Elimina una lista con i suoi film e le sue condivisioni. Non si annulla. */
export async function deleteMovieList(id: string): Promise<void> {
  const { error } = await getSupabase()
    .from("lists")
    .delete()
    .eq("id", id)
    .eq("kind", "movies")
    .not("parent_id", "is", null);
  if (error) throw new Error(error.message);
}

/** Avvisa a ogni modifica dei film fatta altrove (un altro dispositivo, o un amico in una lista condivisa). */
export function subscribeToMovies(onChange: () => void): () => void {
  const supabase = getSupabase();
  const channel = supabase
    .channel("movies")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "movies" },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** «Al cinema» (D79): segna o toglie il film dalla programmazione in sala, con la scadenza. Restituisce l'annullamento. */
export async function setCinema(
  movie: Movie,
  patch: Partial<
    Pick<Movie, "cinema" | "cinema_until" | "cinema_estimate" | "release_date">
  >,
): Promise<() => Promise<void>> {
  const before = {
    cinema: movie.cinema,
    cinema_until: movie.cinema_until,
    cinema_estimate: movie.cinema_estimate,
    release_date: movie.release_date,
  };
  await commit(watchedOps(movie, patch));
  return () => commit(watchedOps({ ...movie, ...patch }, before));
}

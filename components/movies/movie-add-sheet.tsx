"use client";

import { useEffect, useRef, useState } from "react";
import { Poster } from "@/components/movies/poster";
import { Button, inputClass } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { addMovie, removeMovie } from "@/lib/data/movies";
import {
  TmdbError,
  fetchMovieInfo,
  searchMovies,
  suggestMovies,
} from "@/lib/data/tmdb";
import {
  findDuplicate,
  manualDraft,
  titleProblem,
  titleWithYear,
  type MovieDraft,
} from "@/lib/movies/movies";
import {
  draftFromResult,
  suggestionSeeds,
  type SearchResult,
} from "@/lib/movies/tmdb";
import type { Movie } from "@/lib/supabase/types";

type Found = { results: SearchResult[]; note: string | null };

const MESSAGES = {
  not_configured:
    "La ricerca dei film non è ancora attiva: puoi scrivere il titolo a mano.",
  unavailable:
    "La ricerca non risponde (serve la connessione): puoi scrivere il titolo a mano.",
} as const;

/**
 * Aggiungere un film (D78): si scrive il titolo e si sceglie tra i risultati di TMDB (locandina, anno, trama);
 * con il campo vuoto compaiono i suggerimenti. Se la ricerca non c'è, il titolo si aggiunge a mano.
 */
export function MovieAddSheet({
  listId,
  movies,
  onClose,
}: {
  listId: string;
  movies: Movie[];
  onClose: () => void;
}) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [found, setFound] = useState<Found>({ results: [], note: null });
  const [suggestions, setSuggestions] = useState<{
    results: SearchResult[];
    from: "recommendations" | "trending";
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const query = text.trim();

  // Ricerca dopo una breve pausa nella scrittura; una risposta lenta non copre quella più recente.
  useEffect(() => {
    if (query.length < 2) return;
    const mine = ++request.current;
    const timer = setTimeout(() => {
      setLoading(true);
      searchMovies(query)
        .then(
          (results) =>
            mine === request.current &&
            setFound({
              results,
              note:
                results.length === 0
                  ? "Nessun risultato: prova un altro titolo, o aggiungilo a mano."
                  : null,
            }),
        )
        .catch(
          (e) =>
            mine === request.current &&
            setFound({
              results: [],
              note: MESSAGES[e instanceof TmdbError ? e.reason : "unavailable"],
            }),
        )
        .finally(() => mine === request.current && setLoading(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  // Suggerimenti: dagli ultimi film visti, altrimenti i più popolari della settimana.
  useEffect(() => {
    const { seeds, exclude } = suggestionSeeds(
      movies.filter((m) => m.list_id === listId),
    );
    let alive = true;
    suggestMovies(seeds, exclude)
      .then((s) => alive && setSuggestions(s))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [listId, movies]);

  async function add(draft: MovieDraft) {
    const dup = findDuplicate(movies, listId, draft);
    if (dup) {
      toast({
        message:
          dup.status === "watched"
            ? `«${dup.title}» l’hai già visto.`
            : `«${dup.title}» è già in lista.`,
      });
      return;
    }
    setBusy(true);
    setError(null);
    let full = draft;
    if (draft.tmdb_id !== null) {
      // Durata, generi e trama arrivano dalla scheda; se non si riesce, si aggiunge con ciò che c'è.
      try {
        const info = await fetchMovieInfo(draft.tmdb_id);
        if (info) full = info.draft;
      } catch {
        // Si aggiunge comunque.
      }
    }
    try {
      const id = await addMovie(full, listId);
      toast({
        message: `«${full.title}» è in lista`,
        actionLabel: "Annulla",
        onAction: () =>
          void removeMovie({
            ...full,
            id,
            list_id: listId,
            status: "to_watch",
            cinema: false,
            cinema_until: null,
            cinema_estimate: false,
            release_date: full.release_date ?? null,
            watched_at: null,
            event_id: null,
            created_at: "",
            updated_at: "",
          }).catch(() => {}),
      });
      onClose();
    } catch {
      setError("Non aggiunto. Riprova.");
    } finally {
      setBusy(false);
    }
  }

  function addByHand() {
    const problem = titleProblem(text);
    if (problem) return setError(problem);
    void add(manualDraft(text));
  }

  const showFound = query.length >= 2;
  const list = showFound ? found.results : (suggestions?.results ?? []);
  const note = showFound ? found.note : null;

  return (
    <Sheet title="Aggiungi un film" isOpen onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (list.length > 0 && showFound) void add(draftFromResult(list[0]));
          else addByHand();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="movie-title" className="text-xs text-text-2">
            Titolo
          </label>
          <input
            id="movie-title"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            placeholder="Perfect Days"
            autoFocus
            autoComplete="off"
            enterKeyHint="search"
            className={inputClass}
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-gold">
            {error}
          </p>
        ) : null}
        {!showFound && list.length > 0 ? (
          <p className="label-mono">
            {suggestions?.from === "recommendations"
              ? "Ti potrebbero piacere"
              : "Più visti questa settimana"}
          </p>
        ) : null}
        {loading ? <p className="text-sm text-text-3">Cerco…</p> : null}
        {note ? <p className="text-sm text-text-2">{note}</p> : null}
        {list.length > 0 ? (
          <ul className="flex flex-col gap-1.5">
            {list.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void add(draftFromResult(r))}
                  className="flex min-h-[72px] w-full items-center gap-3 rounded-[14px] border border-line bg-surface p-2 text-left hover:bg-surface-2 disabled:opacity-40"
                >
                  <Poster path={r.poster_path} width={44} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-[15px]">
                      {titleWithYear(r)}
                    </span>
                    {r.overview ? (
                      <span className="line-clamp-2 text-xs text-text-3">
                        {r.overview}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            variant="primary"
            disabled={busy || query === ""}
          >
            {showFound && list.length > 0 ? "Aggiungi il primo" : "Aggiungi"}
          </Button>
          {query.length >= 1 && showFound && list.length > 0 ? (
            <Button disabled={busy} onClick={addByHand}>
              Aggiungi «{query}» a mano
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-text-3">
          I dati dei film vengono da TMDB. Un film scritto a mano non ha
          locandina né durata.
        </p>
      </form>
    </Sheet>
  );
}

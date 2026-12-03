"use client";

import { useState } from "react";
import { Poster } from "@/components/movies/poster";
import { Button } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import {
  DURATION_CHOICES,
  NO_FILTER,
  candidates,
  genresOf,
  movieDetails,
  pickTonight,
  randomUnit,
  titleWithYear,
  type TonightFilter,
} from "@/lib/movies/movies";
import type { Movie } from "@/lib/supabase/types";

/**
 * «Stasera cosa guardiamo?» (D78): un film a caso tra quelli da vedere nella lista, filtrabile per durata e
 * genere. «Un altro» non ripropone gli stessi finché ce ne sono. La scelta non cambia nulla da sola.
 */
export function TonightSheet({
  toWatch,
  onOpen,
  onClose,
}: {
  toWatch: Movie[];
  onOpen: (m: Movie) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<TonightFilter>(NO_FILTER);
  // La prima proposta si sceglie una volta sola, all'apertura.
  const [first] = useState(() =>
    pickTonight(toWatch, NO_FILTER, [], randomUnit()),
  );
  const [seen, setSeen] = useState<string[]>(first ? [first.id] : []);
  const [pick, setPick] = useState<Movie | null>(first);
  const genres = genresOf(toWatch);
  const count = candidates(toWatch, filter).length;

  function choose(next: TonightFilter, history: string[]) {
    const movie = pickTonight(toWatch, next, history, randomUnit());
    setFilter(next);
    setPick(movie);
    setSeen(movie ? [...history, movie.id] : history);
  }

  const chip = (label: string, on: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`min-h-11 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-sm ${on ? "border-line-2 bg-surface-2 text-text" : "border-line text-text-2 hover:bg-surface-2"}`}
    >
      {label}
    </button>
  );

  return (
    <Sheet title="Stasera cosa guardiamo?" isOpen onClose={onClose}>
      <div className="flex flex-col gap-2">
        <div
          className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5"
          role="group"
          aria-label="Durata"
        >
          {DURATION_CHOICES.map((d) =>
            chip(d.label, filter.maxMinutes === d.minutes, () =>
              choose(
                {
                  ...filter,
                  maxMinutes:
                    filter.maxMinutes === d.minutes ? null : d.minutes,
                },
                [],
              ),
            ),
          )}
        </div>
        {genres.length > 0 ? (
          <div
            className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5"
            role="group"
            aria-label="Genere"
          >
            {genres.map((g) =>
              chip(g, filter.genre === g, () =>
                choose({ ...filter, genre: filter.genre === g ? null : g }, []),
              ),
            )}
          </div>
        ) : null}
      </div>

      {pick ? (
        <div className="flex flex-col gap-3 rounded-[14px] border border-line bg-surface p-3.5">
          <div className="flex gap-3.5">
            <Poster path={pick.poster_path} width={80} fetchWidth={185} />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-lg font-light leading-tight">
                {titleWithYear(pick)}
              </p>
              <p className="text-sm text-text-2">{movieDetails(pick)}</p>
              {pick.overview ? (
                <p className="line-clamp-4 text-xs text-text-3">
                  {pick.overview}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => onOpen(pick)}>
              Apri la scheda
            </Button>
            {count > 1 ? (
              <Button onClick={() => choose(filter, seen)}>Un altro</Button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="text-sm text-text-2">
          {toWatch.length === 0
            ? "Non hai film da vedere: aggiungine qualcuno."
            : "Nessun film rispetta questi filtri."}
        </p>
      )}
    </Sheet>
  );
}

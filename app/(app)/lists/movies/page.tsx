"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { MovieAddSheet } from "@/components/movies/movie-add-sheet";
import { MovieSheet } from "@/components/movies/movie-sheet";
import { Poster } from "@/components/movies/poster";
import { SuggestSheet } from "@/components/movies/suggest-sheet";
import { TonightSheet } from "@/components/movies/tonight-sheet";
import { ListTabs, SublistHeader } from "@/components/shopping/sublists";
import { Button, Segmented } from "@/components/ui/form";
import { Icon } from "@/components/ui/icon";
import { EmptyState, PageHeader } from "@/components/ui/page-header";
import { useLists, useTimezone, useToday } from "@/lib/data/hooks";
import { useMovies } from "@/lib/data/movies-hooks";
import { useShares } from "@/lib/data/shares";
import { cinemaLabel, inCinema } from "@/lib/movies/cinema";
import {
  movieDetails,
  moviesIn,
  titleWithYear,
  watchedLabel,
  type MovieView,
} from "@/lib/movies/movies";
import { displayName } from "@/lib/sharing/friends";
import { listTabs } from "@/lib/shopping/sublists";
import type { Movie } from "@/lib/supabase/types";

/**
 * Film (D78), dentro Liste. La lista principale è solo tua; le liste con un nome si condividono con gli amici
 * come le sottoliste della Spesa. «Da vedere» e «Visti» sono due viste della stessa lista.
 */
export default function MoviesPage() {
  const me = useAuth().session?.user.id ?? null;
  const movies = useMovies().data ?? [];
  const shares = useShares().data ?? [];
  const tabs = listTabs(useLists().data ?? [], shares, me, "movies");
  const [selected, setSelected] = useState<string | null>(null);
  const tab = tabs.find((t) => t.id === selected) ?? tabs[0];
  const canEdit = tab?.canEdit ?? true;

  const [view, setView] = useState<MovieView>("to_watch");
  const [adding, setAdding] = useState(false);
  const [tonight, setTonight] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [onlyCinema, setOnlyCinema] = useState(false);
  const { today } = useToday(useTimezone());

  const toWatch = tab ? moviesIn(movies, tab.id, "to_watch") : [];
  const cinemaCount = toWatch.filter(inCinema).length;
  const filtering = onlyCinema && view === "to_watch" && cinemaCount > 0;
  const shown = tab
    ? view === "to_watch"
      ? filtering
        ? toWatch.filter(inCinema)
        : toWatch
      : moviesIn(movies, tab.id, "watched")
    : [];
  const open = movies.find((m) => m.id === openId) ?? null;

  /** Chi ha segnato come visto, se non sono io: dal nome dell'amico della lista. */
  function watchedBy(m: Movie): string | null {
    if (!m.watched_by || m.watched_by === me) return null;
    if (tab?.from && tab.from.personId === m.watched_by)
      return displayName(tab.from);
    const friend = shares.find((s) => s.other_id === m.watched_by);
    return friend ? displayName(friend) : "un’altra persona";
  }

  return (
    <>
      <PageHeader
        eyebrow="Liste"
        title={tab && tab.kind !== "main" ? tab.name : "Film"}
        muted={toWatch.length > 0 ? String(toWatch.length) : undefined}
      />

      {tabs.length > 0 ? (
        <ListTabs
          tabs={tabs}
          current={tab?.id}
          onSelect={setSelected}
          scope="movies"
        />
      ) : null}
      {tab ? (
        <SublistHeader
          key={tab.id}
          tab={tab}
          ownNames={tabs.filter((t) => t.kind === "own").map((t) => t.name)}
          onGone={() => setSelected(null)}
          scope="movies"
        />
      ) : null}

      <Segmented
        label="Vista"
        value={view}
        onChange={setView}
        options={[
          { value: "to_watch", label: "Da vedere" },
          { value: "watched", label: "Visti" },
        ]}
      />

      <div className="flex flex-wrap gap-2">
        {canEdit && tab ? (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <span className="flex items-center gap-1.5">
              <Icon name="plus" size={16} />
              Aggiungi un film
            </span>
          </Button>
        ) : null}
        {tab ? (
          <Button onClick={() => setSuggesting(true)}>Suggeriscimi un film</Button>
        ) : null}
        {toWatch.length > 0 ? (
          <Button onClick={() => setTonight(true)}>
            Stasera cosa guardiamo?
          </Button>
        ) : null}
        {view === "to_watch" && cinemaCount > 0 ? (
          <button
            type="button"
            aria-pressed={filtering}
            onClick={() => setOnlyCinema((v) => !v)}
            className={`min-h-11 rounded-full border px-4 text-sm ${filtering ? "border-accent text-accent" : "border-line text-text-2"}`}
          >
            Al cinema · {cinemaCount}
          </button>
        ) : null}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          title={
            view === "to_watch"
              ? "Nessun film da vedere"
              : "Ancora nessun film visto"
          }
          hint={
            view === "to_watch"
              ? canEdit
                ? "Aggiungi un film scrivendone il titolo."
                : "In questa lista non c’è ancora niente."
              : "Quando guardi un film, segnalo come visto dalla sua scheda."
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((m) => {
            const line =
              view === "watched"
                ? watchedLabel(m, watchedBy(m))
                : movieDetails(m);
            const cinema = view === "to_watch" ? cinemaLabel(m, today) : "";
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(m.id)}
                  className="flex min-h-[76px] w-full items-center gap-3 rounded-[14px] border border-line bg-surface p-2 text-left hover:bg-surface-2"
                >
                  <Poster path={m.poster_path} width={44} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-[15px]">
                      {titleWithYear(m)}
                    </span>
                    {line ? (
                      <span className="truncate text-xs text-text-3">
                        {line}
                      </span>
                    ) : null}
                    {cinema ? (
                      <span className="truncate text-xs text-accent">
                        {cinema}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {adding && tab ? (
        <MovieAddSheet
          listId={tab.id}
          movies={movies}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {suggesting && tab ? (
        <SuggestSheet
          listId={tab.id}
          movies={movies.filter((m) => m.list_id === tab.id)}
          canEdit={canEdit}
          onClose={() => setSuggesting(false)}
          onOpen={(m) => {
            setSuggesting(false);
            setOpenId(m.id);
          }}
        />
      ) : null}
      {tonight ? (
        <TonightSheet
          toWatch={toWatch}
          onClose={() => setTonight(false)}
          onOpen={(m) => {
            setTonight(false);
            setOpenId(m.id);
          }}
        />
      ) : null}
      {open ? (
        <MovieSheet
          key={open.id}
          movie={open}
          canEdit={canEdit}
          watchedBy={watchedBy(open)}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </>
  );
}

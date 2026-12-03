"use client";

import { useEffect, useMemo, useState } from "react";
import { Poster } from "@/components/movies/poster";
import { useAddMovie } from "@/components/movies/use-add-movie";
import { Button } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import { TmdbError, discoverMovies } from "@/lib/data/tmdb";
import { titleWithYear } from "@/lib/movies/movies";
import {
  ERAS,
  MAX_PAGE,
  MOODS,
  NO_CRITERIA,
  SUGGEST_DURATIONS,
  discoverRequest,
  fromList,
  listNames,
  ownedIds,
  rank,
  reasonFor,
  suggestionDetails,
  tasteOf,
  type Criteria,
  type Discovered,
  type Suggestion,
} from "@/lib/movies/suggest";
import { suggestionSeeds } from "@/lib/movies/tmdb";
import type { Movie } from "@/lib/supabase/types";

const FROM_LIST = 3;
const NEW_ONES = 6;

const MESSAGES = {
  not_configured: "I film nuovi non sono ancora attivi.",
  unavailable: "Non riesco a cercare film nuovi (serve la connessione).",
} as const;

type Loaded = { key: string; found: Discovered[]; note: string | null };

/**
 * «Suggeriscimi un film» (D79): idee in base a come ti senti e a qualche filtro (durata, epoca, streaming),
 * tenendo conto dei generi dei film che hai già visto. Prima i film già nei «da vedere» che vanno bene,
 * poi film nuovi da TMDB. Non cambia nulla da sola: aggiungere ai «da vedere» è un tocco, con Annulla.
 */
export function SuggestSheet({
  listId,
  movies,
  canEdit,
  onOpen,
  onClose,
}: {
  listId: string;
  /** Tutti i film della lista (da vedere e visti): i visti danno i gusti. */
  movies: Movie[];
  canEdit: boolean;
  onOpen: (m: Movie) => void;
  onClose: () => void;
}) {
  const adder = useAddMovie(listId, movies);
  const [criteria, setCriteria] = useState<Criteria>(NO_CRITERIA);
  const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set());
  const thisYear = new Date().getFullYear();

  const mine = useMemo(() => movies.filter((m) => m.list_id === listId), [movies, listId]);
  const taste = useMemo(() => tasteOf(mine), [mine]);
  const toWatch = useMemo(() => mine.filter((m) => m.status === "to_watch"), [mine]);
  const owned = useMemo(() => new Set(ownedIds(mine)), [mine]);
  const request = useMemo(() => {
    const { seeds, exclude } = suggestionSeeds(mine);
    return discoverRequest(criteria, taste, seeds, exclude, page, thisYear);
  }, [mine, criteria, taste, page, thisYear]);
  const key = JSON.stringify(request);

  // Cerca dopo una breve pausa, così più tocchi sui filtri fanno una richiesta sola; una risposta lenta non copre la più recente.
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      discoverMovies(request)
        .then((found) => alive && setLoaded({ key, found, note: null }))
        .catch((e) => alive && setLoaded({ key, found: [], note: MESSAGES[e instanceof TmdbError ? e.reason : "unavailable"] }));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, request]);

  const loading = loaded?.key !== key;
  const local = useMemo(() => fromList(toWatch, criteria, taste, thisYear).slice(0, FROM_LIST), [toWatch, criteria, taste, thisYear]);
  const fresh = useMemo(() => (loaded ? rank(loaded.found, criteria, taste, owned).slice(0, NEW_ONES) : []), [loaded, criteria, taste, owned]);

  const titleOf = (tmdbId: number) => mine.find((m) => m.tmdb_id === tmdbId)?.title ?? null;
  const change = (patch: Partial<Criteria>) => {
    setCriteria((c) => ({ ...c, ...patch }));
    setPage(1);
  };

  const chip = (label: string, on: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`min-h-11 whitespace-nowrap rounded-full border px-3.5 text-sm ${on ? "border-line-2 bg-surface-2 text-text" : "border-line text-text-2 hover:bg-surface-2"}`}
    >
      {label}
    </button>
  );
  const group = (label: string, children: React.ReactNode) => (
    <div className="flex flex-col gap-1.5">
      <p className="label-mono">{label}</p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
        {children}
      </div>
    </div>
  );

  async function addNew(s: Suggestion) {
    if (!(await adder.add(s.draft))) return;
    if (s.draft.tmdb_id !== null) setAdded((prev) => new Set(prev).add(s.draft.tmdb_id as number));
  }

  const card = (s: Suggestion) => {
    const tmdbId = s.draft.tmdb_id;
    const isAdded = tmdbId !== null && added.has(tmdbId);
    const reason = reasonFor(s, criteria, taste, titleOf);
    const details = suggestionDetails(s);
    return (
      <li key={s.movie?.id ?? `t${tmdbId}`} className="flex flex-col gap-3 rounded-[14px] border border-line bg-surface p-3.5">
        <div className="flex gap-3.5">
          <Poster path={s.draft.poster_path} width={64} fetchWidth={154} />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-base font-light leading-tight">{titleWithYear(s.draft)}</p>
            {details ? <p className="text-xs text-text-2">{details}</p> : null}
            {reason ? <p className="text-xs text-text-3">{reason}</p> : null}
            {s.draft.overview ? <p className="line-clamp-3 text-xs text-text-3">{s.draft.overview}</p> : null}
          </div>
        </div>
        {s.movie ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => onOpen(s.movie as Movie)}>Apri la scheda</Button>
          </div>
        ) : canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button disabled={isAdded || adder.busy} onClick={() => void addNew(s)}>
              {isAdded ? "In lista ✓" : "Aggiungi ai da vedere"}
            </Button>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <Sheet title="Suggeriscimi un film" isOpen onClose={onClose}>
      <div className="flex flex-col gap-4">
        {group(
          "Come ti senti?",
          MOODS.map((m) => chip(m.label, criteria.mood === m.id, () => change({ mood: criteria.mood === m.id ? null : m.id }))),
        )}
        {group(
          "Durata",
          SUGGEST_DURATIONS.map((d) => chip(d.label, criteria.maxMinutes === d.minutes, () => change({ maxMinutes: criteria.maxMinutes === d.minutes ? null : d.minutes }))),
        )}
        {group(
          "Epoca",
          ERAS.map((e) => chip(e.label, criteria.era === e.id, () => change({ era: criteria.era === e.id ? null : e.id }))),
        )}
        {group("Altro", [
          chip("In streaming in Italia", criteria.streaming, () => change({ streaming: !criteria.streaming })),
          ...(taste.basedOn > 0 ? [chip("In base ai miei gusti", criteria.useTaste, () => change({ useTaste: !criteria.useTaste }))] : []),
        ])}
        {taste.basedOn > 0 && criteria.useTaste ? (
          <p className="text-xs text-text-3">Dai {taste.basedOn} film che hai visto ti piacciono soprattutto {listNames(taste.genres).toLowerCase()}.</p>
        ) : taste.basedOn === 0 ? (
          <p className="text-xs text-text-3">Segna come visti almeno tre film e i suggerimenti terranno conto dei tuoi gusti.</p>
        ) : null}

        {local.length > 0 ? (
          <section className="flex flex-col gap-2" aria-label="Dalla tua lista">
            <p className="label-mono">Dalla tua lista</p>
            <ul className="flex flex-col gap-2">{local.map(card)}</ul>
            {criteria.streaming ? <p className="text-xs text-text-3">Il filtro streaming vale solo per i film nuovi: la lista non sa dove si vede ciascun film.</p> : null}
          </section>
        ) : null}

        <section className="flex flex-col gap-2" aria-label="Da scoprire" aria-busy={loading}>
          <p className="label-mono">Da scoprire</p>
          {loading ? <p className="text-sm text-text-3">Cerco…</p> : null}
          {!loading && loaded?.note ? <p className="text-sm text-text-2">{loaded.note}</p> : null}
          {!loading && !loaded?.note && fresh.length === 0 ? <p className="text-sm text-text-2">Nessun film nuovo con questi filtri: prova ad allargarli.</p> : null}
          {!loading && fresh.length > 0 ? (
            <>
              <ul className="flex flex-col gap-2">{fresh.map(card)}</ul>
              <div>
                <Button onClick={() => setPage((p) => (p >= MAX_PAGE ? 1 : p + 1))}>Altre idee</Button>
              </div>
            </>
          ) : null}
        </section>
        {adder.error ? (
          <p role="alert" className="text-sm text-gold">
            {adder.error}
          </p>
        ) : null}
        <p className="text-xs text-text-3">I film nuovi e le piattaforme vengono da TMDB e JustWatch.</p>
      </div>
    </Sheet>
  );
}

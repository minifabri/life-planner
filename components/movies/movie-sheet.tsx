"use client";

import { useEffect, useState } from "react";
import { Poster } from "@/components/movies/poster";
import { Button, Field, inputClass } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth/auth-provider";
import {
  markToWatch,
  markWatched,
  removeMovie,
  scheduleEvening,
  setCinema,
  setLiked,
  setRating,
  unlinkEvening,
} from "@/lib/data/movies";
import { useEveningEvents } from "@/lib/data/movies-hooks";
import { useAreas, useTimezone, useToday } from "@/lib/data/hooks";
import { fetchMovieInfo } from "@/lib/data/tmdb";
import {
  addDays,
  isoWeekday,
  shortDate,
  localTimeString,
  type LocalDate,
} from "@/lib/dates/local";
import { localDateString } from "@/lib/dates/today";
import {
  CINEMA_OFF,
  cinemaLabel,
  cinemaOn,
  cinemaUntilPatch,
} from "@/lib/movies/cinema";
import {
  movieDetails,
  hasHalf,
  LIKES,
  likesLabel,
  nextRating,
  RATINGS,
  ratingLabel,
  titleWithYear,
  toggleHalf,
  toggleLike,
  watchedLabel,
} from "@/lib/movies/movies";
import { providerNames, type MovieInfo } from "@/lib/movies/tmdb";
import type { Movie } from "@/lib/supabase/types";

/** Il sabato più vicino da oggi (oggi compreso), per proporre la data della serata. */
function nextSaturday(today: LocalDate): LocalDate {
  return addDays(today, (6 - isoWeekday(today) + 7) % 7);
}

/**
 * La scheda di un film (D78): trama, dove vederlo in Italia, «Segna come visto» con Annulla, «Serata film» in
 * calendario e «Togli dalla lista». `canEdit` è falso in una lista ricevuta in sola vista; la serata la crea solo
 * chi possiede la lista.
 */
export function MovieSheet({
  movie,
  canEdit,
  watchedBy,
  onClose,
}: {
  movie: Movie;
  canEdit: boolean;
  watchedBy: string | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const tz = useTimezone();
  const { today } = useToday(tz);
  const me = useAuth().session?.user.id ?? null;
  const mine = !movie.owner_id || !me || movie.owner_id === me;
  const areas = useAreas().data ?? [];
  const evening = useEveningEvents(
    movie.event_id ? [movie.event_id] : [],
  ).data?.find((e) => e.id === movie.event_id && !e.deleted_at);

  const [info, setInfo] = useState<MovieInfo | null>(null);
  const [planning, setPlanning] = useState(false);
  const [day, setDay] = useState<LocalDate>(() => nextSaturday(today));
  const [time, setTime] = useState("21:00");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);

  // Dove vederlo: dalla scheda di TMDB; senza rete o senza TMDB non compare.
  useEffect(() => {
    if (movie.tmdb_id === null) return;
    let alive = true;
    fetchMovieInfo(movie.tmdb_id)
      .then((i) => alive && setInfo(i))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [movie.tmdb_id]);

  async function run(
    work: () => Promise<void>,
    failure = "Modifica non salvata. Riprova.",
  ) {
    setBusy(true);
    try {
      await work();
    } catch {
      toast({ message: failure, tone: "warn" });
    } finally {
      setBusy(false);
    }
  }

  const undoToast = (message: string, undo: () => Promise<void>) =>
    toast({
      message,
      actionLabel: "Annulla",
      onAction: () =>
        void undo().catch(() =>
          toast({ message: "Annulla non riuscito. Riprova.", tone: "warn" }),
        ),
    });

  const watched = movie.status === "watched";
  const liked = movie.liked ?? [];

  const saveRating = (next: number | null) =>
    run(async () =>
      undoToast(
        next ? `Voto: ${ratingLabel(next)}` : "Voto tolto",
        await setRating(movie, next),
      ),
    );
  // Le voci si accendono e spengono da sole: ogni tocco si annulla toccando di nuovo.
  const saveLiked = (next: string[]) =>
    run(async () => {
      await setLiked(movie, next);
    });
  const details = movieDetails(movie, 4);
  const providers = info?.providers;
  const eveningDay = evening
    ? evening.all_day
      ? evening.start_date
      : evening.start_at
        ? localDateString(new Date(evening.start_at), evening.tz ?? tz)
        : null
    : null;
  const eveningTime =
    evening && !evening.all_day && evening.start_at
      ? localTimeString(new Date(evening.start_at), evening.tz ?? tz)
      : null;

  return (
    <Sheet title="Film" isOpen onClose={onClose}>
      <div className="flex gap-3.5">
        <Poster path={movie.poster_path} width={92} fetchWidth={185} />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-xl font-light leading-tight">
            {titleWithYear(movie)}
          </h2>
          {movie.original_title && movie.original_title !== movie.title ? (
            <p className="text-xs text-text-3">{movie.original_title}</p>
          ) : null}
          {details ? <p className="text-sm text-text-2">{details}</p> : null}
          {watched ? (
            <p className="text-sm text-accent">
              {watchedLabel(movie, watchedBy)}
            </p>
          ) : null}
          {info?.inTheaters ? (
            <p className="text-sm text-text-2">Al cinema ora</p>
          ) : null}
        </div>
      </div>

      {watched && (canEdit || movie.rating || liked.length > 0) ? (
        <section
          aria-label="Voto"
          className="flex flex-col gap-3 rounded-[14px] border border-line px-3.5 py-2.5"
        >
          <h3 className="label-mono">
            {movie.rating
              ? `Voto: ${ratingLabel(movie.rating)}`
              : canEdit
                ? "Che voto gli dai?"
                : "Voto"}
          </h3>
          {canEdit ? (
            <>
              <div
                role="group"
                aria-label="Voto da 1 a 10"
                className="grid grid-cols-5 gap-2"
              >
                {RATINGS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={
                      movie.rating !== null && Math.floor(movie.rating) === n
                    }
                    disabled={busy}
                    onClick={() => void saveRating(nextRating(movie.rating, n))}
                    className={`min-h-[44px] rounded-[12px] border text-[15px] ${
                      movie.rating !== null && Math.floor(movie.rating) === n
                        ? "border-transparent bg-accent-fill text-on-accent"
                        : "border-line bg-surface hover:bg-surface-2"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-pressed={hasHalf(movie.rating)}
                disabled={busy || movie.rating === null || movie.rating >= 10}
                onClick={() => void saveRating(toggleHalf(movie.rating))}
                className={`min-h-[44px] self-start rounded-full border px-4 text-sm disabled:opacity-40 ${
                  hasHalf(movie.rating)
                    ? "border-transparent bg-accent-fill text-on-accent"
                    : "border-line bg-surface hover:bg-surface-2"
                }`}
              >
                + mezzo punto
              </button>
              {movie.rating ? (
                <p className="text-xs text-text-3">
                  Tocca di nuovo il numero per togliere il voto.
                </p>
              ) : null}
            </>
          ) : null}

          {canEdit || liked.length > 0 ? (
            <div className="flex flex-col gap-2">
              <h4 className="label-mono">Cosa ti è piaciuto</h4>
              {canEdit ? (
                <div
                  role="group"
                  aria-label="Cosa ti è piaciuto"
                  className="flex flex-wrap gap-2"
                >
                  {LIKES.map((l) => {
                    const on = liked.includes(l.key);
                    return (
                      <button
                        key={l.key}
                        type="button"
                        aria-pressed={on}
                        disabled={busy}
                        onClick={() => void saveLiked(toggleLike(liked, l.key))}
                        className={`min-h-[44px] rounded-full border px-4 text-sm ${
                          on
                            ? "border-transparent bg-accent-fill text-on-accent"
                            : "border-line bg-surface hover:bg-surface-2"
                        }`}
                      >
                        {l.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-text-2">{likesLabel(liked)}</p>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      {movie.overview ? (
        <p className="text-sm leading-relaxed text-text-2">{movie.overview}</p>
      ) : null}

      {providers &&
      (providers.flatrate.length > 0 ||
        providers.rent.length > 0 ||
        providers.buy.length > 0) ? (
        <section
          aria-label="Dove vederlo"
          className="flex flex-col gap-1 rounded-[14px] border border-line px-3.5 py-2.5"
        >
          <h3 className="label-mono">Dove vederlo in Italia</h3>
          {providers.flatrate.length > 0 ? (
            <p className="text-sm">
              In abbonamento: {providerNames(providers.flatrate)}
            </p>
          ) : null}
          {providers.rent.length > 0 ? (
            <p className="text-sm text-text-2">
              A noleggio: {providerNames(providers.rent)}
            </p>
          ) : null}
          {providers.buy.length > 0 ? (
            <p className="text-sm text-text-2">
              Da acquistare: {providerNames(providers.buy)}
            </p>
          ) : null}
          <p className="text-xs text-text-3">
            Dati di JustWatch, tramite TMDB.
          </p>
        </section>
      ) : info && !info.inTheaters ? (
        <p className="text-sm text-text-3">
          Non risulta su nessuna piattaforma in Italia.
        </p>
      ) : null}

      {evening && eveningDay ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-line px-3.5 py-2">
          <p className="text-sm text-text-2">
            Serata film · {shortDate(eveningDay)}
            {eveningTime ? `, ${eveningTime}` : ""}
          </p>
          {mine && canEdit ? (
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() => void run(() => unlinkEvening(movie))}
            >
              Scollega
            </Button>
          ) : null}
        </div>
      ) : null}

      {!watched && mine && canEdit ? (
        <section
          aria-label="Al cinema"
          className="flex flex-col gap-2 rounded-[14px] border border-line px-3.5 py-2.5"
        >
          {movie.cinema ? (
            <>
              <p className="text-sm">{cinemaLabel(movie, today)}</p>
              <Field label="Entro quando vederlo" htmlFor="cinema-until">
                <input
                  id="cinema-until"
                  type="date"
                  value={movie.cinema_until ?? ""}
                  disabled={busy}
                  onChange={(e) => {
                    const value = e.target.value || null;
                    void run(async () =>
                      undoToast(
                        value
                          ? `Scadenza: ${shortDate(value)}`
                          : "Scadenza tolta",
                        await setCinema(movie, cinemaUntilPatch(value)),
                      ),
                    );
                  }}
                  className={inputClass}
                />
              </Field>
              {movie.cinema_estimate ? (
                <p className="text-xs text-text-3">
                  È una stima: uscita in sala più 5 settimane. Controlla gli
                  orari del tuo cinema.
                </p>
              ) : null}
              <p className="text-xs text-text-3">
                Ti avvisiamo 3 giorni prima
                {movie.release_date && movie.release_date > today
                  ? " e il giorno dell’uscita"
                  : ""}
                .
              </p>
              <div>
                <Button
                  variant="quiet"
                  disabled={busy}
                  onClick={() =>
                    void run(async () =>
                      undoToast(
                        "Non più al cinema",
                        await setCinema(movie, CINEMA_OFF),
                      ),
                    )
                  }
                >
                  Non più al cinema
                </Button>
              </div>
            </>
          ) : (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const release_date =
                    movie.release_date ?? info?.draft.release_date ?? null;
                  undoToast(
                    "Segnato da vedere al cinema",
                    await setCinema(movie, {
                      ...cinemaOn({ release_date }, today),
                      release_date,
                    }),
                  );
                })
              }
            >
              Da vedere al cinema
            </Button>
          )}
        </section>
      ) : null}

      {planning ? (
        <form
          className="flex flex-col gap-3 rounded-[14px] border border-line p-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const area = areas.find(
                (a) => !a.archived_at && a.name === "Tempo libero",
              );
              await scheduleEvening(movie, {
                day,
                time,
                tz,
                areaId: area?.id ?? null,
              });
              toast({
                message: `Serata film il ${shortDate(day)}, ${time}. Per invitare qualcuno, condividi l’evento dal calendario.`,
              });
              setPlanning(false);
            });
          }}
        >
          <div className="flex gap-3">
            <Field label="Giorno" htmlFor="evening-day">
              <input
                id="evening-day"
                type="date"
                value={day}
                onChange={(e) => e.target.value && setDay(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Ora" htmlFor="evening-time">
              <input
                id="evening-time"
                type="time"
                value={time}
                onChange={(e) => e.target.value && setTime(e.target.value)}
                className={inputClass}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy}>
              Metti in calendario
            </Button>
            <Button variant="quiet" onClick={() => setPlanning(false)}>
              Indietro
            </Button>
          </div>
        </form>
      ) : null}

      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          {watched ? (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  undoToast(
                    `«${movie.title}» è di nuovo da vedere`,
                    await markToWatch(movie),
                  );
                  onClose();
                })
              }
            >
              Rimetti da vedere
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  undoToast(
                    `«${movie.title}» è tra i visti`,
                    await markWatched(movie, today, me),
                  );
                  onClose();
                })
              }
            >
              Segna come visto
            </Button>
          )}
          {!watched && mine && !planning && !evening ? (
            <Button onClick={() => setPlanning(true)}>Serata film</Button>
          ) : null}
          {confirmRemove ? (
            <>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    undoToast(
                      `«${movie.title}» tolto dalla lista`,
                      await removeMovie(movie),
                    );
                    onClose();
                  })
                }
              >
                Toglilo
              </Button>
              <Button variant="quiet" onClick={() => setConfirmRemove(false)}>
                Annulla
              </Button>
            </>
          ) : (
            <Button variant="quiet" onClick={() => setConfirmRemove(true)}>
              Togli dalla lista
            </Button>
          )}
        </div>
      ) : (
        <p className="text-xs text-text-3">Questa lista è solo da vedere.</p>
      )}
    </Sheet>
  );
}

import {
  addDays,
  diffDays,
  shortDate,
  atLocalTime,
  type LocalDate,
} from "../dates/local";
import type { Movie } from "../supabase/types";

/**
 * Film al cinema (D79). Un film «da vedere» si può segnare «Al cinema», con una scadenza: «entro quando vederlo».
 * TMDB conosce l'uscita in sala ma non la fine della programmazione, quindi la scadenza parte da una stima
 * (uscita + 5 settimane) che chi usa l'app può cambiare o togliere. Logica pura, senza rete.
 */

export type CinemaFields = Pick<
  Movie,
  "cinema" | "cinema_until" | "cinema_estimate" | "release_date"
>;

export const CINEMA_WEEKS = 5;
/** Giorni prima della scadenza in cui arriva l'avviso. */
export const WARN_DAYS = 3;
/** Da quanti giorni prima della scadenza compare la riga discreta in Oggi. */
export const SOON_DAYS = 7;
/** Ora (locale) degli avvisi: mattina, rispettando la fascia di silenzio. */
export const CINEMA_NOTIFY_TIME = "09:00";

/** La scadenza stimata: uscita in sala + 5 settimane; null se non si sa l'uscita o la stima è già passata. */
export function estimateUntil(
  release: LocalDate | null,
  today: LocalDate,
): LocalDate | null {
  if (!release) return null;
  const until = addDays(release, CINEMA_WEEKS * 7);
  return until >= today ? until : null;
}

/** I campi da salvare quando si segna «Al cinema»: la stima se c'è, altrimenti nessuna scadenza. */
export function cinemaOn(
  movie: Pick<Movie, "release_date">,
  today: LocalDate,
): Pick<Movie, "cinema" | "cinema_until" | "cinema_estimate"> {
  const until = estimateUntil(movie.release_date, today);
  return { cinema: true, cinema_until: until, cinema_estimate: until !== null };
}

/** I campi da salvare quando si toglie «Al cinema» (si torna a un film da vedere a casa). */
export const CINEMA_OFF: Pick<
  Movie,
  "cinema" | "cinema_until" | "cinema_estimate"
> = { cinema: false, cinema_until: null, cinema_estimate: false };

/** Una data scelta a mano: non è più una stima. Vuota = nessuna scadenza. */
export function cinemaUntilPatch(
  until: LocalDate | null,
): Pick<Movie, "cinema_until" | "cinema_estimate"> {
  return { cinema_until: until, cinema_estimate: false };
}

/** Il film non è ancora uscito in sala. */
export const notReleased = (
  m: Pick<Movie, "release_date">,
  today: LocalDate,
): boolean => m.release_date !== null && m.release_date > today;

/** Un film «Al cinema» ancora da vedere. */
export const inCinema = (m: Pick<Movie, "cinema" | "status">): boolean =>
  m.cinema && m.status === "to_watch";

/** Testo per la riga in lista: «Al cinema · entro il 12 gen (stima)», «Al cinema dal 12 dic», «Al cinema». */
export function cinemaLabel(m: CinemaFields, today: LocalDate): string {
  if (!m.cinema) return "";
  if (m.release_date && m.release_date > today)
    return `In sala dal ${shortDate(m.release_date)}`;
  if (!m.cinema_until) return "Al cinema";
  const left = diffDays(m.cinema_until, today);
  const when =
    left < 0
      ? `scaduto il ${shortDate(m.cinema_until)}`
      : left === 0
        ? "entro oggi"
        : `entro il ${shortDate(m.cinema_until)}`;
  return `Al cinema · ${when}${m.cinema_estimate ? " (stima)" : ""}`;
}

/** I film in scadenza da mostrare, discreti, in Oggi: dagli ultimi 7 giorni fino alla scadenza compresa. */
export function endingSoon(
  movies: readonly Movie[],
  today: LocalDate,
): Movie[] {
  return movies
    .filter(
      (m) =>
        inCinema(m) &&
        m.cinema_until !== null &&
        !notReleased(m, today) &&
        m.cinema_until >= today &&
        diffDays(m.cinema_until, today) <= SOON_DAYS,
    )
    .sort(
      (a, b) =>
        (a.cinema_until as string).localeCompare(b.cinema_until as string) ||
        a.title.localeCompare(b.title, "it"),
    );
}

/** «Ancora 3 giorni», «Ultimo giorno», «Ancora 1 giorno». */
export function daysLeftLabel(until: LocalDate, today: LocalDate): string {
  const n = diffDays(until, today);
  return n <= 0
    ? "Ultimo giorno"
    : n === 1
      ? "Ancora 1 giorno"
      : `Ancora ${n} giorni`;
}

/** Chiave della risposta «Sei riuscito a vedere … al cinema?»: «No» non torna (D70). */
export const cinemaQuestionKey = (movieId: string) => `movie-cinema:${movieId}`;

/** I film di cui chiedere se si è riusciti a vederli: scadenza passata, ancora da vedere, senza risposta. */
export function cinemaQuestions(
  movies: readonly Movie[],
  answered: ReadonlySet<string>,
  today: LocalDate,
): Movie[] {
  return movies
    .filter(
      (m) =>
        inCinema(m) &&
        m.cinema_until !== null &&
        m.cinema_until < today &&
        !answered.has(cinemaQuestionKey(m.id)),
    )
    .sort(
      (a, b) =>
        (a.cinema_until as string).localeCompare(b.cinema_until as string) ||
        a.title.localeCompare(b.title, "it"),
    );
}

// ---------------------------------------------------------------------------
// Avvisi
// ---------------------------------------------------------------------------

export type CinemaReminder = {
  key: string;
  targetId: string;
  fireAt: Date;
  title: string;
  body: string;
  url: string;
};

/**
 * Gli avvisi dei film al cinema che scattano in (from, to]: il giorno dell'uscita («esce oggi in sala») e
 * 3 giorni prima della scadenza. Solo film ancora «da vedere» e «Al cinema»; la chiave evita di avvisare due volte,
 * e cambiando la scadenza cambia anche la chiave. `shift` applica la fascia di silenzio.
 */
export function planCinemaReminders(
  movies: readonly Pick<
    Movie,
    "id" | "title" | "cinema" | "status" | "cinema_until" | "release_date"
  >[],
  from: Date,
  to: Date,
  tz: string,
  shift: (at: Date) => Date,
): CinemaReminder[] {
  const out: CinemaReminder[] = [];
  const add = (r: Omit<CinemaReminder, "fireAt" | "url">, day: LocalDate) => {
    const fireAt = shift(atLocalTime(day, CINEMA_NOTIFY_TIME, tz));
    if (fireAt > from && fireAt <= to)
      out.push({ ...r, fireAt, url: "/lists/movies" });
  };
  for (const m of movies) {
    if (!m.cinema || m.status !== "to_watch") continue;
    if (m.release_date)
      add(
        {
          key: `movie:${m.id}:release:${m.release_date}`,
          targetId: m.id,
          title: m.title,
          body: "Esce oggi in sala",
        },
        m.release_date,
      );
    if (m.cinema_until) {
      add(
        {
          key: `movie:${m.id}:until:${m.cinema_until}`,
          targetId: m.id,
          title: m.title,
          body: `Al cinema ancora per ${WARN_DAYS} giorni, fino al ${shortDate(m.cinema_until)}`,
        },
        addDays(m.cinema_until, -WARN_DAYS),
      );
    }
  }
  return out.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
}

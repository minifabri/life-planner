import { describe, expect, it } from "vitest";
import type { Movie } from "../supabase/types";
import {
  CINEMA_OFF,
  cinemaLabel,
  cinemaOn,
  cinemaQuestionKey,
  cinemaQuestions,
  cinemaUntilPatch,
  daysLeftLabel,
  endingSoon,
  estimateUntil,
  planCinemaReminders,
} from "./cinema";

const movie = (over: Partial<Movie> & { id: string }): Movie => ({
  list_id: "L1",
  tmdb_id: null,
  title: over.id,
  original_title: null,
  year: null,
  poster_path: null,
  overview: null,
  runtime_min: null,
  genres: [],
  status: "to_watch",
  watched_at: null,
  rating: null,
  liked: [],
  event_id: null,
  cinema: true,
  cinema_until: null,
  cinema_estimate: false,
  release_date: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

describe("scadenza stimata", () => {
  it("uscita + 5 settimane, solo se non è già passata", () => {
    expect(estimateUntil("2026-12-04", "2026-12-03")).toBe("2027-01-08");
    expect(estimateUntil("2026-09-01", "2026-12-03")).toBeNull();
    expect(estimateUntil(null, "2026-12-03")).toBeNull();
  });

  it("segnando «Al cinema» la stima è marcata, senza uscita non c'è scadenza", () => {
    expect(cinemaOn({ release_date: "2026-12-04" }, "2026-12-03")).toEqual({
      cinema: true,
      cinema_until: "2027-01-08",
      cinema_estimate: true,
    });
    expect(cinemaOn({ release_date: null }, "2026-12-03")).toEqual({
      cinema: true,
      cinema_until: null,
      cinema_estimate: false,
    });
    expect(CINEMA_OFF).toEqual({
      cinema: false,
      cinema_until: null,
      cinema_estimate: false,
    });
  });

  it("una data scelta a mano non è più una stima", () => {
    expect(cinemaUntilPatch("2027-01-10")).toEqual({
      cinema_until: "2027-01-10",
      cinema_estimate: false,
    });
    expect(cinemaUntilPatch(null)).toEqual({
      cinema_until: null,
      cinema_estimate: false,
    });
  });
});

describe("testo in lista", () => {
  const today = "2026-12-03";
  it("dice entro quando, con la stima", () => {
    expect(
      cinemaLabel(
        movie({ id: "a", cinema_until: "2027-01-08", cinema_estimate: true }),
        today,
      ),
    ).toBe("Al cinema · entro il 8 gen (stima)");
    expect(
      cinemaLabel(movie({ id: "a", cinema_until: "2026-12-03" }), today),
    ).toBe("Al cinema · entro oggi");
    expect(
      cinemaLabel(movie({ id: "a", cinema_until: "2026-12-01" }), today),
    ).toBe("Al cinema · scaduto il 1 dic");
    expect(cinemaLabel(movie({ id: "a" }), today)).toBe("Al cinema");
  });
  it("film non ancora uscito; niente se non è al cinema", () => {
    expect(
      cinemaLabel(movie({ id: "a", release_date: "2026-12-10" }), today),
    ).toBe("In sala dal 10 dic");
    expect(cinemaLabel(movie({ id: "a", cinema: false }), today)).toBe("");
  });
});

describe("in Oggi", () => {
  const today = "2026-12-03";
  it("in scadenza: dagli ultimi 7 giorni fino alla scadenza, solo da vedere", () => {
    const list = [
      movie({ id: "lontano", cinema_until: "2026-12-20" }),
      movie({ id: "vicino", cinema_until: "2026-12-08" }),
      movie({ id: "oggi", cinema_until: "2026-12-03" }),
      movie({ id: "scaduto", cinema_until: "2026-12-02" }),
      movie({
        id: "visto",
        cinema_until: "2026-12-05",
        status: "watched",
        watched_at: "2026-12-02",
      }),
      movie({ id: "casa", cinema: false }),
      movie({
        id: "futuro",
        cinema_until: "2026-12-06",
        release_date: "2026-12-05",
      }),
    ];
    expect(endingSoon(list, today).map((m) => m.id)).toEqual([
      "oggi",
      "vicino",
    ]);
  });

  it("scritte dei giorni", () => {
    expect(daysLeftLabel("2026-12-03", today)).toBe("Ultimo giorno");
    expect(daysLeftLabel("2026-12-04", today)).toBe("Ancora 1 giorno");
    expect(daysLeftLabel("2026-12-06", today)).toBe("Ancora 3 giorni");
  });

  it("la domanda dopo la scadenza: una volta, mai se risposta", () => {
    const list = [
      movie({ id: "a", cinema_until: "2026-12-02" }),
      movie({ id: "b", cinema_until: "2026-12-03" }),
      movie({ id: "c", cinema_until: "2026-11-30" }),
    ];
    expect(cinemaQuestions(list, new Set(), today).map((m) => m.id)).toEqual([
      "c",
      "a",
    ]);
    expect(
      cinemaQuestions(list, new Set([cinemaQuestionKey("c")]), today).map(
        (m) => m.id,
      ),
    ).toEqual(["a"]);
  });
});

describe("avvisi", () => {
  const tz = "Europe/Rome";
  const same = (d: Date) => d;
  const from = new Date("2026-12-04T00:00:00Z");
  const to = new Date("2026-12-05T00:00:00Z");

  it("3 giorni prima della scadenza, al mattino", () => {
    const r = planCinemaReminders(
      [movie({ id: "a", title: "Dune", cinema_until: "2026-12-07" })],
      from,
      to,
      tz,
      same,
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      key: "movie:a:until:2026-12-07",
      title: "Dune",
      url: "/lists/movies",
    });
    expect(r[0].fireAt.toISOString()).toBe("2026-12-04T08:00:00.000Z");
  });

  it("il giorno dell'uscita", () => {
    const r = planCinemaReminders(
      [movie({ id: "a", title: "Dune", release_date: "2026-12-04" })],
      from,
      to,
      tz,
      same,
    );
    expect(r.map((x) => x.body)).toEqual(["Esce oggi in sala"]);
  });

  it("niente se visto, non al cinema, o fuori dall'intervallo; cambiando scadenza cambia la chiave", () => {
    const base = { id: "a", cinema_until: "2026-12-07" };
    expect(
      planCinemaReminders(
        [movie({ ...base, status: "watched", watched_at: "2026-12-04" })],
        from,
        to,
        tz,
        same,
      ),
    ).toEqual([]);
    expect(
      planCinemaReminders(
        [movie({ ...base, cinema: false })],
        from,
        to,
        tz,
        same,
      ),
    ).toEqual([]);
    expect(
      planCinemaReminders(
        [movie({ ...base, cinema_until: "2026-12-20" })],
        from,
        to,
        tz,
        same,
      ),
    ).toEqual([]);
    expect(
      planCinemaReminders(
        [movie({ id: "a", cinema_until: "2026-12-08" })],
        from,
        new Date("2026-12-06T00:00:00Z"),
        tz,
        same,
      )[0].key,
    ).toBe("movie:a:until:2026-12-08");
  });
});

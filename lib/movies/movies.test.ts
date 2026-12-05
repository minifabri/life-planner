import { describe, expect, it } from "vitest";
import type { EventRow, Movie } from "../supabase/types";
import {
  NO_FILTER,
  LIKES,
  RATINGS,
  candidates,
  cleanLikes,
  eveningTitle,
  findDuplicate,
  isRating,
  genresOf,
  hasHalf,
  manualDraft,
  movieDetails,
  moviesIn,
  nextRating,
  pickTonight,
  posterUrl,
  likesLabel,
  ratingLabel,
  seenQuestionKey,
  seenQuestions,
  titleProblem,
  titleWithYear,
  toggleHalf,
  toggleLike,
  watchedLabel,
} from "./movies";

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
  cinema: false,
  cinema_until: null,
  cinema_estimate: false,
  release_date: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

const event = (over: Partial<EventRow> & { id: string }): EventRow =>
  ({
    title: "Serata film: X",
    notes: null,
    location: null,
    start_at: "2026-12-05T20:00:00Z",
    end_at: null,
    all_day: false,
    start_date: null,
    end_date: null,
    tz: "Europe/Rome",
    deleted_at: null,
    ...over,
  }) as EventRow;

describe("locandina e dettagli", () => {
  it("costruisce l'indirizzo solo per percorsi di TMDB", () => {
    expect(posterUrl("/abc123.jpg")).toBe(
      "https://image.tmdb.org/t/p/w154/abc123.jpg",
    );
    expect(posterUrl("/abc.jpg", 342)).toBe(
      "https://image.tmdb.org/t/p/w342/abc.jpg",
    );
    expect(posterUrl(null)).toBeNull();
    expect(posterUrl("https://evil.example/x.jpg")).toBeNull();
    expect(posterUrl("/../x")).toBeNull();
  });

  it("mostra solo ciò che si sa", () => {
    expect(
      movieDetails(
        movie({
          id: "a",
          year: 2021,
          runtime_min: 130,
          genres: ["Fantascienza", "Dramma", "Avventura"],
        }),
      ),
    ).toBe("2021 · 2 h 10 · Fantascienza, Dramma");
    expect(movieDetails(movie({ id: "a" }))).toBe("");
    expect(movieDetails(movie({ id: "a", runtime_min: 95 }))).toBe("1 h 35");
    expect(movieDetails(movie({ id: "a", runtime_min: 45 }))).toBe("45 min");
  });

  it("aggiunge l'anno al titolo", () => {
    expect(titleWithYear({ title: "Dune", year: 2021 })).toBe("Dune (2021)");
    expect(titleWithYear({ title: "Dune", year: null })).toBe("Dune");
  });
});

describe("titolo scritto a mano", () => {
  it("rifiuta vuoto e troppo lungo", () => {
    expect(titleProblem("  ")).toMatch(/titolo/);
    expect(titleProblem("x".repeat(201))).toMatch(/200/);
    expect(titleProblem("Il pranzo di Babette")).toBeNull();
  });

  it("crea una bozza senza dati di TMDB", () => {
    expect(manualDraft("  Perfect Days ")).toMatchObject({
      tmdb_id: null,
      title: "Perfect Days",
      genres: [],
    });
  });
});

describe("doppioni", () => {
  const movies = [
    movie({ id: "a", tmdb_id: 438631, title: "Dune", year: 2021 }),
    movie({ id: "b", title: "Perfect Days", year: 2023 }),
    movie({ id: "c", list_id: "L2", tmdb_id: 7, title: "Altro" }),
  ];

  it("riconosce lo stesso film di TMDB", () => {
    expect(
      findDuplicate(movies, "L1", {
        tmdb_id: 438631,
        title: "Dune: Parte uno",
        year: 2021,
      })?.id,
    ).toBe("a");
  });

  it("riconosce titolo e anno scritti a mano, senza badare a maiuscole e accenti", () => {
    expect(
      findDuplicate(movies, "L1", {
        tmdb_id: null,
        title: "perfect  days",
        year: 2023,
      })?.id,
    ).toBe("b");
    expect(
      findDuplicate(movies, "L1", {
        tmdb_id: null,
        title: "Perfect Days",
        year: null,
      })?.id,
    ).toBe("b");
  });

  it("distingue i remake e le altre liste", () => {
    expect(
      findDuplicate(movies, "L1", { tmdb_id: 1, title: "Dune", year: 1984 }),
    ).toBeNull();
    expect(
      findDuplicate(movies, "L1", { tmdb_id: 7, title: "Altro", year: null }),
    ).toBeNull();
  });
});

describe("viste della lista", () => {
  const movies = [
    movie({ id: "a", title: "A", created_at: "2026-12-02T10:00:00Z" }),
    movie({ id: "b", title: "B", created_at: "2026-12-01T10:00:00Z" }),
    movie({ id: "c", title: "C", status: "watched", watched_at: "2026-11-20" }),
    movie({ id: "d", title: "D", status: "watched", watched_at: "2026-11-25" }),
    movie({ id: "e", list_id: "L2" }),
  ];

  it("da vedere: dal più vecchio", () => {
    expect(moviesIn(movies, "L1", "to_watch").map((m) => m.id)).toEqual([
      "b",
      "a",
    ]);
  });

  it("visti: dall'ultimo visto", () => {
    expect(moviesIn(movies, "L1", "watched").map((m) => m.id)).toEqual([
      "d",
      "c",
    ]);
  });

  it("scrive chi e quando", () => {
    expect(
      watchedLabel({ status: "watched", watched_at: "2026-12-03" }, null),
    ).toBe("Visto il 3 dic");
    expect(
      watchedLabel({ status: "watched", watched_at: "2026-12-03" }, "Ada"),
    ).toBe("Visto il 3 dic · da Ada");
    expect(watchedLabel({ status: "to_watch", watched_at: null }, "Ada")).toBe(
      "",
    );
  });
});

describe("voto", () => {
  it("accetta solo voti da 1 a 10 a passi di mezzo punto", () => {
    expect(RATINGS).toHaveLength(10);
    for (const ok of [1, 1.5, 8, 8.5, 9.5, 10]) expect(isRating(ok)).toBe(true);
    for (const bad of [0, 0.5, 10.5, 11, 7.3, 7.25, -1, NaN, Infinity, null, undefined, "8"])
      expect(isRating(bad)).toBe(false);
  });

  it("scrive il voto con la virgola, solo se c'è", () => {
    expect(ratingLabel(8)).toBe("8/10");
    expect(ratingLabel(8.5)).toBe("8,5/10");
    expect(ratingLabel(null)).toBe("");
    expect(ratingLabel(undefined)).toBe("");
    expect(ratingLabel(10.5)).toBe("");
  });

  it("un tocco dà il voto, sullo stesso numero lo toglie, su un altro lo cambia tenendo il mezzo punto", () => {
    expect(nextRating(null, 7)).toBe(7);
    expect(nextRating(7, 7)).toBeNull();
    expect(nextRating(7.5, 7)).toBeNull();
    expect(nextRating(7, 9)).toBe(9);
    expect(nextRating(7.5, 9)).toBe(9.5);
    expect(nextRating(7.5, 10)).toBe(10);
    expect(nextRating(7, 0)).toBe(7);
    expect(nextRating(7, 7.5)).toBe(7);
  });

  it("il mezzo punto si aggiunge e si toglie, ma non oltre 10 e non senza voto", () => {
    expect(toggleHalf(8)).toBe(8.5);
    expect(toggleHalf(8.5)).toBe(8);
    expect(toggleHalf(10)).toBe(10);
    expect(toggleHalf(null)).toBeNull();
    expect(hasHalf(8.5)).toBe(true);
    expect(hasHalf(8)).toBe(false);
    expect(hasHalf(null)).toBe(false);
  });

  it("compare accanto a chi e quando", () => {
    const base = { status: "watched", watched_at: "2026-12-03" } as const;
    expect(watchedLabel({ ...base, rating: 8 }, null)).toBe("Visto il 3 dic · 8/10");
    expect(watchedLabel({ ...base, rating: 8.5 }, "Ada")).toBe(
      "Visto il 3 dic · da Ada · 8,5/10",
    );
    expect(watchedLabel({ ...base, rating: null }, null)).toBe("Visto il 3 dic");
  });
});

describe("cosa è piaciuto", () => {
  it("tiene solo le voci note, senza doppioni, nell'ordine dell'elenco", () => {
    expect(cleanLikes(["finale", "regia", "regia", "boh"])).toEqual(["regia", "finale"]);
    expect(cleanLikes(null)).toEqual([]);
    expect(LIKES.length).toBeLessThanOrEqual(14);
  });

  it("accende e spegne una voce", () => {
    expect(toggleLike([], "regia")).toEqual(["regia"]);
    expect(toggleLike(["regia"], "fotografia")).toEqual(["regia", "fotografia"]);
    expect(toggleLike(["regia", "fotografia"], "regia")).toEqual(["fotografia"]);
    expect(toggleLike(["regia"], "boh")).toEqual(["regia"]);
  });

  it("le descrive in una frase", () => {
    expect(likesLabel([])).toBe("");
    expect(likesLabel(["regia"])).toBe("Regia");
    expect(likesLabel(["finale", "regia"])).toBe("Regia e finale");
    expect(likesLabel(["colonna_sonora", "regia", "fotografia"])).toBe(
      "Regia, fotografia e colonna sonora",
    );
  });
});

describe("Stasera cosa guardiamo?", () => {
  const movies = [
    movie({ id: "corto", runtime_min: 85, genres: ["Commedia"] }),
    movie({ id: "medio", runtime_min: 115, genres: ["Dramma"] }),
    movie({ id: "lungo", runtime_min: 170, genres: ["Dramma", "Storia"] }),
    movie({ id: "ignoto", runtime_min: null, genres: [] }),
    movie({
      id: "visto",
      status: "watched",
      watched_at: "2026-11-01",
      runtime_min: 80,
      genres: ["Commedia"],
    }),
  ];

  it("filtra per durata (i film senza durata restano) e genere; mai i visti", () => {
    expect(candidates(movies, NO_FILTER).map((m) => m.id)).toEqual([
      "corto",
      "medio",
      "lungo",
      "ignoto",
    ]);
    expect(
      candidates(movies, { maxMinutes: 120, genre: null }).map((m) => m.id),
    ).toEqual(["corto", "medio", "ignoto"]);
    expect(
      candidates(movies, { maxMinutes: null, genre: "Dramma" }).map(
        (m) => m.id,
      ),
    ).toEqual(["medio", "lungo"]);
  });

  it("elenca i generi dei film da vedere", () => {
    expect(genresOf(movies)).toEqual(["Commedia", "Dramma", "Storia"]);
  });

  it("sceglie con il numero casuale e salta quelli già proposti", () => {
    expect(pickTonight(movies, NO_FILTER, [], 0)?.id).toBe("corto");
    expect(pickTonight(movies, NO_FILTER, [], 0.99)?.id).toBe("ignoto");
    expect(pickTonight(movies, NO_FILTER, ["corto"], 0)?.id).toBe("medio");
  });

  it("finiti i film, ricomincia ma non ripropone subito l'ultimo", () => {
    const seen = ["corto", "medio", "lungo", "ignoto"];
    expect(pickTonight(movies, NO_FILTER, seen, 0.99)?.id).not.toBe("ignoto");
  });

  it("con un solo film lo ripropone; senza film dà null", () => {
    expect(
      pickTonight([movie({ id: "solo" })], NO_FILTER, ["solo"], 0.5)?.id,
    ).toBe("solo");
    expect(
      pickTonight(movies, { maxMinutes: 30, genre: "Storia" }, [], 0),
    ).toBeNull();
  });
});

describe("Avete visto …? dopo una Serata film", () => {
  const now = new Date("2026-12-06T10:00:00Z");
  const today = "2026-12-06";
  const none = new Set<string>();

  it("titolo dell'evento", () => {
    expect(eveningTitle("Dune")).toBe("Serata film: Dune");
  });

  it("chiede quando la serata è finita e il film non è stato segnato", () => {
    const q = seenQuestions(
      [movie({ id: "a", event_id: "e1" })],
      [event({ id: "e1" })],
      none,
      now,
      today,
    );
    expect(q.map((x) => x.movie.id)).toEqual(["a"]);
  });

  it("non chiede prima che la serata finisca", () => {
    const early = new Date("2026-12-05T21:00:00Z");
    expect(
      seenQuestions(
        [movie({ id: "a", event_id: "e1" })],
        [event({ id: "e1" })],
        none,
        early,
        "2026-12-05",
      ),
    ).toEqual([]);
    const withEnd = event({ id: "e1", end_at: "2026-12-05T22:30:00Z" });
    expect(
      seenQuestions(
        [movie({ id: "a", event_id: "e1" })],
        [withEnd],
        none,
        new Date("2026-12-05T22:31:00Z"),
        "2026-12-05",
      ),
    ).toHaveLength(1);
  });

  it("per un evento di tutto il giorno chiede dal giorno dopo", () => {
    const day = event({
      id: "e1",
      all_day: true,
      start_at: null,
      start_date: "2026-12-06",
    });
    expect(
      seenQuestions(
        [movie({ id: "a", event_id: "e1" })],
        [day],
        none,
        now,
        "2026-12-06",
      ),
    ).toEqual([]);
    expect(
      seenQuestions(
        [movie({ id: "a", event_id: "e1" })],
        [day],
        none,
        now,
        "2026-12-07",
      ),
    ).toHaveLength(1);
  });

  it("niente domanda se già visto, già risposto, senza evento o con l'evento eliminato", () => {
    const e = event({ id: "e1" });
    expect(
      seenQuestions(
        [
          movie({
            id: "a",
            event_id: "e1",
            status: "watched",
            watched_at: "2026-12-05",
          }),
        ],
        [e],
        none,
        now,
        today,
      ),
    ).toEqual([]);
    expect(
      seenQuestions(
        [movie({ id: "a", event_id: "e1" })],
        [e],
        new Set([seenQuestionKey("a")]),
        now,
        today,
      ),
    ).toEqual([]);
    expect(seenQuestions([movie({ id: "a" })], [e], none, now, today)).toEqual(
      [],
    );
    expect(
      seenQuestions(
        [movie({ id: "a", event_id: "e1" })],
        [event({ id: "e1", deleted_at: "2026-12-05T12:00:00Z" })],
        none,
        now,
        today,
      ),
    ).toEqual([]);
    expect(
      seenQuestions(
        [movie({ id: "a", event_id: "gone" })],
        [e],
        none,
        now,
        today,
      ),
    ).toEqual([]);
  });
});

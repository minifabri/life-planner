import { describe, expect, it } from "vitest";
import {
  NO_PROVIDERS,
  draftFromResult,
  parseInfo,
  parseProviders,
  parseResults,
  providerNames,
  suggestionSeeds,
} from "./tmdb";

describe("risultati della ricerca", () => {
  it("tiene solo le righe valide", () => {
    const rows = parseResults([
      {
        id: 1,
        title: "Dune",
        original_title: "Dune",
        year: 2021,
        poster_path: "/a.jpg",
        overview: "…",
      },
      { id: "2", title: "Id sbagliato" },
      { id: 3, title: "" },
      null,
      { id: 4, title: "Senza dati" },
    ]);
    expect(rows.map((r) => r.id)).toEqual([1, 4]);
    expect(rows[1]).toMatchObject({ year: null, poster_path: null });
    expect(parseResults("no")).toEqual([]);
  });

  it("crea la bozza da un risultato, senza durata né generi", () => {
    expect(
      draftFromResult({
        id: 7,
        title: "X",
        original_title: null,
        year: 2020,
        poster_path: null,
        overview: null,
      }),
    ).toMatchObject({ tmdb_id: 7, runtime_min: null, genres: [] });
  });
});

describe("piattaforme", () => {
  it("legge i tre elenchi e accetta solo link di TMDB", () => {
    const p = parseProviders({
      flatrate: [{ name: "Netflix", logo_path: "/n.jpg" }, { name: "" }],
      rent: [{ name: "Apple TV" }],
      link: "https://www.themoviedb.org/movie/1/watch",
    });
    expect(p.flatrate).toEqual([{ name: "Netflix", logo_path: "/n.jpg" }]);
    expect(p.rent).toHaveLength(1);
    expect(p.buy).toEqual([]);
    expect(p.link).toBe("https://www.themoviedb.org/movie/1/watch");
    expect(parseProviders({ link: "https://evil.example/" }).link).toBeNull();
    expect(parseProviders(undefined)).toEqual(NO_PROVIDERS);
  });

  it("elenca i nomi senza doppi e con un tetto", () => {
    expect(
      providerNames([
        { name: "A", logo_path: null },
        { name: "A", logo_path: null },
        { name: "B", logo_path: null },
      ]),
    ).toBe("A, B");
    expect(
      providerNames(
        ["A", "B", "C", "D", "E"].map((name) => ({ name, logo_path: null })),
      ),
    ).toBe("A, B, C, D e altre");
  });
});

describe("scheda completa", () => {
  it("legge la risposta di details", () => {
    const info = parseInfo({
      movie: {
        tmdb_id: 5,
        title: "Perfect Days",
        original_title: "Perfect Days",
        year: 2023,
        poster_path: "/p.jpg",
        overview: "…",
        runtime_min: 124,
        genres: ["Dramma", 3],
      },
      providers: { flatrate: [{ name: "MUBI" }] },
      in_theaters: true,
    });
    expect(info?.draft).toMatchObject({
      tmdb_id: 5,
      runtime_min: 124,
      genres: ["Dramma"],
    });
    expect(info?.providers.flatrate[0].name).toBe("MUBI");
    expect(info?.inTheaters).toBe(true);
  });

  it("scarta risposte non valide", () => {
    expect(parseInfo(null)).toBeNull();
    expect(parseInfo({ movie: { title: "Senza id" } })).toBeNull();
    expect(parseInfo({ error: "not_configured" })).toBeNull();
  });
});

describe("suggerimenti", () => {
  it("parte dagli ultimi tre visti e esclude tutti i film già in lista", () => {
    const { seeds, exclude } = suggestionSeeds([
      { tmdb_id: 1, status: "watched", watched_at: "2026-11-01" },
      { tmdb_id: 2, status: "watched", watched_at: "2026-11-20" },
      { tmdb_id: 3, status: "watched", watched_at: "2026-10-01" },
      { tmdb_id: 4, status: "watched", watched_at: "2026-09-01" },
      { tmdb_id: 5, status: "to_watch", watched_at: null },
      { tmdb_id: null, status: "watched", watched_at: "2026-12-01" },
    ]);
    expect(seeds).toEqual([2, 1, 3]);
    expect(exclude.sort()).toEqual([1, 2, 3, 4, 5]);
  });
});

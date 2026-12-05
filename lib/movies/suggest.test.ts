import { describe, expect, it } from "vitest";
import type { Movie } from "../supabase/types";
import { manualDraft } from "./movies";
import {
  MIN_FOR_TASTE,
  MOODS,
  NO_CRITERIA,
  NO_TASTE,
  discoverRequest,
  eraAllows,
  fromList,
  genreId,
  genresToAsk,
  listNames,
  ownedIds,
  rank,
  reasonFor,
  suggestionDetails,
  tasteOf,
  type Criteria,
  type Discovered,
} from "./suggest";
import { parseSuggestions } from "./tmdb";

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
  cinema: false,
  cinema_until: null,
  cinema_estimate: false,
  release_date: null,
  watched_at: null,
  rating: null,
  liked: [],
  event_id: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

const watched = (id: string, genres: string[], at: string) => movie({ id, status: "watched", watched_at: at, genres });
const crit = (over: Partial<Criteria>): Criteria => ({ ...NO_CRITERIA, ...over });

describe("generi", () => {
  it("riconosce i nomi di TMDB, senza badare a maiuscole e accenti, e qualche alias", () => {
    expect(genreId("Commedia")).toBe(35);
    expect(genreId("  fantascienza ")).toBe(878);
    expect(genreId("Fantastico")).toBe(14);
    expect(genreId("Boh")).toBeNull();
  });

  it("ogni umore ha almeno un genere noto", () => {
    for (const m of MOODS) expect(m.genres.length).toBeGreaterThan(0);
    expect(new Set(MOODS.map((m) => m.id)).size).toBe(MOODS.length);
  });

  it("elenca i nomi con la «e»", () => {
    expect(listNames([35])).toBe("Commedia");
    expect(listNames([35, 18, 53])).toBe("Commedia, Dramma e Thriller");
    expect(listNames([])).toBe("");
  });
});

describe("gusti", () => {
  it("con meno di tre film visti non ricava niente", () => {
    expect(tasteOf([watched("a", ["Commedia"], "2026-01-01"), watched("b", ["Commedia"], "2026-01-02")])).toEqual(NO_TASTE);
    expect(MIN_FOR_TASTE).toBe(3);
  });

  it("prende i generi più frequenti e ignora i da vedere e i generi sconosciuti", () => {
    const t = tasteOf([
      watched("a", ["Commedia", "Dramma"], "2026-01-01"),
      watched("b", ["Commedia", "Boh"], "2026-01-02"),
      watched("c", ["Commedia", "Thriller"], "2026-01-03"),
      watched("d", ["Dramma"], "2026-01-04"),
      movie({ id: "x", genres: ["Horror", "Horror", "Horror"] }),
    ]);
    expect(t.basedOn).toBe(4);
    expect(t.genres[0]).toBe(35);
    expect(t.genres).toContain(18);
    expect(t.genres).not.toContain(27);
  });

  it("a parità vince il più recente", () => {
    const t = tasteOf([watched("a", ["Horror"], "2026-01-01"), watched("b", ["Western"], "2026-01-02"), watched("c", ["Commedia"], "2026-01-03")]);
    expect(t.genres[0]).toBe(35);
  });
});

describe("epoca", () => {
  it("recenti e classici; l'anno ignoto passa", () => {
    expect(eraAllows("recent", 2020, 2026)).toBe(true);
    expect(eraAllows("recent", 2010, 2026)).toBe(false);
    expect(eraAllows("classic", 1985, 2026)).toBe(true);
    expect(eraAllows("classic", 2005, 2026)).toBe(false);
    expect(eraAllows("classic", null, 2026)).toBe(true);
    expect(eraAllows(null, 1900, 2026)).toBe(true);
  });
});

describe("cosa chiedere a TMDB", () => {
  const taste = { genres: [18, 35], basedOn: 5 };

  it("con un umore chiede i suoi generi; senza, i gusti; senza gusti, niente", () => {
    expect(genresToAsk(crit({ mood: "laugh" }), taste)).toEqual([35]);
    expect(genresToAsk(crit({}), taste)).toEqual([18, 35]);
    expect(genresToAsk(crit({ useTaste: false }), taste)).toEqual([]);
    expect(genresToAsk(crit({}), NO_TASTE)).toEqual([]);
  });

  it("traduce i filtri e limita la pagina", () => {
    const r = discoverRequest(crit({ era: "recent", maxMinutes: 120, streaming: true }), taste, [1, 2], [9], 99, 2026);
    expect(r).toMatchObject({ yearFrom: 2016, yearTo: null, maxMinutes: 120, streaming: true, page: 5, exclude: [9] });
    expect(discoverRequest(crit({ era: "classic" }), taste, [], [], 0, 2026)).toMatchObject({ yearFrom: null, yearTo: 1999, page: 1 });
  });

  it("i consigli «simili a …» si usano solo senza filtri di durata e piattaforma, e con i gusti accesi", () => {
    expect(discoverRequest(crit({}), taste, [1], [], 1, 2026).seeds).toEqual([1]);
    expect(discoverRequest(crit({ maxMinutes: 90 }), taste, [1], [], 1, 2026).seeds).toEqual([]);
    expect(discoverRequest(crit({ streaming: true }), taste, [1], [], 1, 2026).seeds).toEqual([]);
    expect(discoverRequest(crit({ useTaste: false }), taste, [1], [], 1, 2026).seeds).toEqual([]);
  });
});

describe("dalla tua lista", () => {
  const taste = { genres: [18], basedOn: 5 };
  const list = [
    movie({ id: "comm", title: "Commedia", genres: ["Commedia"], runtime_min: 95, year: 2022 }),
    movie({ id: "dram", title: "Dramma", genres: ["Dramma"], runtime_min: 150, year: 1980 }),
    movie({ id: "nogen", title: "Senza dati" }),
    movie({ id: "seen", title: "Visto", genres: ["Commedia"], status: "watched" }),
  ];

  it("l'umore scarta i film di altri generi ma non quelli senza generi", () => {
    const ids = fromList(list, crit({ mood: "laugh" }), taste, 2026).map((s) => s.movie?.id);
    expect(ids).toEqual(["comm", "nogen"]);
  });

  it("durata ed epoca filtrano; la durata ignota resta", () => {
    expect(fromList(list, crit({ maxMinutes: 120 }), taste, 2026).map((s) => s.movie?.id)).toEqual(["comm", "nogen"]);
    expect(fromList(list, crit({ era: "classic" }), taste, 2026).map((s) => s.movie?.id)).toEqual(["dram", "nogen"]);
  });

  it("senza umore i gusti mettono avanti i film del genere amato", () => {
    expect(fromList(list, crit({}), taste, 2026)[0].movie?.id).toBe("dram");
    expect(fromList(list, crit({ useTaste: false }), taste, 2026)[0].movie?.id).toBe("comm");
  });
});

describe("film nuovi", () => {
  const found = (id: number, genreIds: number[], rating: number | null, because: number | null = null): Discovered => ({
    draft: { ...manualDraft(`F${id}`), tmdb_id: id },
    genreIds,
    rating,
    because,
  });
  const taste = { genres: [18], basedOn: 5 };

  it("mette avanti l'umore, poi i gusti e i consigli, poi il voto; esclude ciò che hai già e i doppioni", () => {
    const out = rank([found(1, [28], 9), found(2, [35], 6.5), found(3, [18], 7), found(4, [35, 18], 6.5, 99), found(5, [35], 8), found(2, [35], 9)], crit({ mood: "laugh" }), taste, new Set([5]));
    expect(out.map((s) => s.draft.tmdb_id)).toEqual([4, 2, 3, 1]);
  });

  it("con i gusti spenti non pesano e «simile a» non conta", () => {
    const out = rank([found(1, [18], 6), found(2, [35], 7, 99)], crit({ useTaste: false }), taste, new Set());
    expect(out.map((s) => s.draft.tmdb_id)).toEqual([2, 1]);
  });

  it("a parità mantiene l'ordine di arrivo", () => {
    expect(rank([found(1, [], null), found(2, [], null), found(3, [], null)], NO_CRITERIA, NO_TASTE, new Set()).map((s) => s.draft.tmdb_id)).toEqual([1, 2, 3]);
  });

  it("scarta quelli senza numero TMDB", () => {
    expect(rank([{ draft: manualDraft("A mano"), genreIds: [], rating: null, because: null }], NO_CRITERIA, NO_TASTE, new Set())).toEqual([]);
  });

  it("non si riproporne ciò che è già in lista: i numeri, i più recenti per primi", () => {
    expect(ownedIds([movie({ id: "a", tmdb_id: 1, created_at: "2026-01-01" }), movie({ id: "b", tmdb_id: null }), movie({ id: "c", tmdb_id: 3, created_at: "2026-02-01" })])).toEqual([3, 1]);
  });
});

describe("motivo e dettagli", () => {
  const taste = { genres: [18, 35], basedOn: 5 };
  const titleOf = (id: number) => (id === 99 ? "Perfect Days" : null);

  it("dice «Simile a …» e il genere dell'umore", () => {
    const text = reasonFor({ genreIds: [35, 18], because: 99, movie: null }, crit({ mood: "laugh" }), taste, titleOf);
    expect(text).toBe("Simile a «Perfect Days» · Commedia: voglia di ridere");
  });

  it("senza umore parla dei gusti; senza gusti accesi tace", () => {
    expect(reasonFor({ genreIds: [18], because: null, movie: null }, crit({}), taste, titleOf)).toBe("Ti piacciono dramma");
    expect(reasonFor({ genreIds: [18], because: null, movie: null }, crit({ useTaste: false }), taste, titleOf)).toBe("");
  });

  it("un film della lista lo dice", () => {
    expect(reasonFor({ genreIds: [], because: null, movie: movie({ id: "a" }) }, crit({}), NO_TASTE, titleOf)).toBe("È nella tua lista");
  });

  it("un titolo di partenza sconosciuto non si cita", () => {
    expect(reasonFor({ genreIds: [], because: 5, movie: null }, crit({}), NO_TASTE, titleOf)).toBe("");
  });

  it("la riga dei dettagli: dalla lista durata e generi, dai nuovi anno, generi e voto", () => {
    expect(suggestionDetails({ draft: { ...manualDraft("X"), year: 2021, runtime_min: 130, genres: ["Dramma"] }, genreIds: [], rating: null })).toBe("2021 · 2 h 10 · Dramma");
    expect(suggestionDetails({ draft: { ...manualDraft("X"), year: 2021 }, genreIds: [35, 18, 53], rating: 7.84 })).toBe("2021 · Commedia, Dramma · 7,8/10");
  });
});

describe("lettura dei risultati della funzione", () => {
  it("tiene generi, voto e film di partenza validi e butta il resto", () => {
    const out = parseSuggestions([
      { id: 1, title: "A", year: 2020, poster_path: "/a.jpg", overview: "x", genre_ids: [35, "x", 18], rating: 7.26, because: 5 },
      { id: 2, title: "B", genre_ids: "no", rating: 11, because: -3 },
      { id: "3", title: "Scartato" },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ genreIds: [35, 18], rating: 7.3, because: 5 });
    expect(out[0].draft).toMatchObject({ tmdb_id: 1, runtime_min: null, genres: [] });
    expect(out[1]).toMatchObject({ genreIds: [], rating: null, because: null });
    expect(parseSuggestions("no")).toEqual([]);
  });
});

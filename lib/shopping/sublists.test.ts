import { describe, expect, it } from "vitest";
import type { Share } from "../sharing/shares";
import type { List } from "../supabase/types";
import { isMainShopping, listNameProblem, listTabs, receivedLabel } from "./sublists";

const list = (over: Partial<List>): List => ({ id: "l", kind: "shopping", name: "Spesa", parent_id: null, owner_id: "bea", ...over });

const share = (over: Partial<Share>): Share => ({
  id: "s1",
  direction: "incoming",
  other_id: "ada",
  name: "Ada",
  email: "ada@esempio.it",
  target_type: "list",
  target_id: "ada-cena",
  role: "edit",
  status: "accepted",
  title: "Cena",
  start_at: null,
  all_day: null,
  start_date: null,
  tz: null,
  recipient_area_id: null,
  recipient_attention: null,
  created_at: "2026-11-30T08:00:00Z",
  acted_at: null,
  ...over,
});

describe("isMainShopping", () => {
  it("la Spesa mia senza genitore; non le sottoliste, non la Wishlist, non quella di altri", () => {
    expect(isMainShopping(list({}), "bea")).toBe(true);
    expect(isMainShopping(list({ owner_id: undefined }), "bea")).toBe(true);
    expect(isMainShopping(list({ parent_id: "main" }), "bea")).toBe(false);
    expect(isMainShopping(list({ kind: "wishlist" }), "bea")).toBe(false);
    expect(isMainShopping(list({ owner_id: "ada" }), "bea")).toBe(false);
  });
});

describe("listTabs", () => {
  const lists = [
    list({ id: "main" }),
    list({ id: "wish", kind: "wishlist", name: "Wishlist" }),
    list({ id: "mia-b", name: "Zaino", parent_id: "main" }),
    list({ id: "mia-a", name: "Cena di sabato", parent_id: "main" }),
    list({ id: "ada-cena", name: "Picnic", parent_id: "ada-main", owner_id: "ada" }),
    list({ id: "ada-altra", name: "Aperitivo", parent_id: "ada-main", owner_id: "ada" }),
  ];

  it("Spesa, poi le mie nell'ordine di nascita, poi le ricevute accettate per nome", () => {
    const tabs = listTabs(lists, [share({}), share({ id: "s2", target_id: "ada-altra", role: "view" })], "bea");
    expect(tabs.map((t) => [t.id, t.kind, t.canEdit])).toEqual([
      ["main", "main", true],
      ["mia-b", "own", true],
      ["mia-a", "own", true],
      ["ada-altra", "received", false],
      ["ada-cena", "received", true],
    ]);
    expect(tabs[0].name).toBe("Spesa");
    expect(tabs[4].from?.name).toBe("Ada");
    expect(tabs[4].shareId).toBe("s1");
  });

  it("una lista di altri senza condivisione accettata non compare", () => {
    const tabs = listTabs(lists, [share({ status: "pending" }), share({ id: "s2", target_id: "ada-altra", direction: "outgoing" })], "bea");
    expect(tabs.some((t) => t.kind === "received")).toBe(false);
  });
});

describe("liste dei Film (D78)", () => {
  const lists = [
    list({ id: "main" }),
    list({ id: "film", kind: "movies", name: "Film" }),
    list({ id: "serata", kind: "movies", name: "Serata con Cleo", parent_id: "film" }),
    list({ id: "ada-film", kind: "movies", name: "Classici", parent_id: "ada-main", owner_id: "ada" }),
    list({ id: "ada-cena", name: "Picnic", parent_id: "ada-main", owner_id: "ada" }),
  ];

  it("ogni tipo vede solo le sue liste", () => {
    const received = [share({ target_id: "ada-film" }), share({ id: "s2", target_id: "ada-cena" })];
    expect(listTabs(lists, received, "bea", "movies").map((t) => [t.id, t.kind, t.name])).toEqual([
      ["film", "main", "Film"],
      ["serata", "own", "Serata con Cleo"],
      ["ada-film", "received", "Classici"],
    ]);
    expect(listTabs(lists, received, "bea").map((t) => t.id)).toEqual(["main", "ada-cena"]);
  });

  it("riconosce la lista principale e vieta il suo nome", () => {
    expect(isMainShopping(list({ kind: "movies" }), "bea", "movies")).toBe(true);
    expect(isMainShopping(list({ kind: "movies" }), "bea")).toBe(false);
    expect(listNameProblem("film", [], "movies")).toMatch(/principale/);
    expect(listNameProblem("Spesa", [], "movies")).toBeNull();
    expect(listNameProblem("", [], "movies")).toMatch(/Serata con Cleo/);
  });
});

describe("listNameProblem", () => {
  it("vuoto, troppo lungo, «Spesa», doppione", () => {
    expect(listNameProblem("  ", [])).toMatch(/Scrivi un nome/);
    expect(listNameProblem("x".repeat(61), [])).toMatch(/60/);
    expect(listNameProblem("spesa", [])).toMatch(/principale/);
    expect(listNameProblem("cena di Sabato", ["Cena di sabato"])).toMatch(/già una lista/);
    expect(listNameProblem("Cena di sabato", ["Zaino"])).toBeNull();
  });
});

describe("receivedLabel", () => {
  it("chi e cosa si può fare", () => {
    expect(receivedLabel({ from: { shareId: "s", personId: "a", name: "Ada", email: "a@x.it" }, canEdit: true })).toBe("Da Ada · Puoi modificarla");
    expect(receivedLabel({ from: null, canEdit: false })).toBe("Da un amico · Solo da vedere");
  });
});

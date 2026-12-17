import { describe, expect, it } from "vitest";
import { isWriteTool, outcomeNote, parseProposals, planProposal, type ProposalContext } from "./proposals";

const ctx: ProposalContext = {
  id: "p1",
  mode: "confirm",
  today: "2026-12-16",
  tz: "Europe/Rome",
  openShopping: [{ name: "Latte di avena" }],
  wantedWishlist: [{ name: "Zaino", brand: "Fjällräven" }],
};

describe("isWriteTool", () => {
  it("riconosce solo gli strumenti di proposta", () => {
    expect(isWriteTool("propose_task")).toBe(true);
    expect(isWriteTool("get_agenda")).toBe(false);
    expect(isWriteTool("toString")).toBe(false);
  });
});

describe("planProposal: attività", () => {
  it("prepara una proposta per oggi, senza salvare nulla", () => {
    const r = planProposal("propose_task", { title: "Chiamare il dentista" }, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok || !r.proposal) throw new Error();
    expect(r.proposal.kind).toBe("task");
    expect(r.proposal.mode).toBe("confirm");
    expect(r.proposal.summary).toBe("Aggiungo attività «Chiamare il dentista» per oggi.");
    expect(r.proposal.rows[0]).toMatchObject({ title: "Chiamare il dentista", date: "2026-12-16", source: "manual" });
    expect(r.message).toContain("Proposta pronta");
  });
  it("rifiuta argomenti non validi con un messaggio utile al modello", () => {
    expect(planProposal("propose_task", { title: "" }, ctx)).toEqual({ ok: false, error: "Manca il titolo dell'attività." });
    expect(planProposal("propose_task", { title: "x", date: "domani" }, ctx).ok).toBe(false);
  });
});

describe("planProposal: eventi", () => {
  it("un evento con orario", () => {
    const r = planProposal("propose_event", { title: "Cena con Anna", date: "2026-12-20", start_time: "20:00" }, { ...ctx, mode: "direct" });
    if (!r.ok || !r.proposal) throw new Error();
    expect(r.proposal.mode).toBe("direct");
    expect(r.proposal.summary).toBe("Aggiungo evento «Cena con Anna» il 2026-12-20 alle 20:00.");
    expect(r.proposal.rows[0]).toMatchObject({ all_day: false, tz: "Europe/Rome", source: "app" });
  });
  it("senza data non si indovina", () => {
    expect(planProposal("propose_event", { title: "Cena" }, ctx).ok).toBe(false);
  });
});

describe("planProposal: Spesa e Wishlist", () => {
  it("non ripropone ciò che c'è già", () => {
    const r = planProposal("propose_shopping", { items: ["latte di avena", "2 pomodori"] }, ctx);
    if (!r.ok || !r.proposal) throw new Error();
    expect(r.proposal.rows).toEqual([{ name: "pomodori", quantity: "2" }]);
    expect(r.proposal.already).toEqual(["latte di avena"]);
    expect(r.proposal.summary).toBe("Aggiungo alla Spesa: pomodori (2).");
  });
  it("se è tutto già in lista non c'è proposta", () => {
    const r = planProposal("propose_shopping", { items: ["Latte di avena"] }, ctx);
    expect(r).toMatchObject({ ok: true, proposal: null });
  });
  it("Wishlist: dedup per nome e marca", () => {
    const r = planProposal("propose_wishlist", { items: [{ name: "Zaino", brand: "Fjällräven" }, { name: "Zaino", brand: "Kånken" }] }, ctx);
    if (!r.ok || !r.proposal) throw new Error();
    expect(r.proposal.rows).toHaveLength(1);
    expect(r.proposal.already).toEqual(["Zaino (Fjällräven)"]);
  });
  it("elenco vuoto è un errore", () => {
    expect(planProposal("propose_shopping", { items: [] }, ctx).ok).toBe(false);
  });
});

describe("parseProposals", () => {
  const good = { id: "a", kind: "shopping", mode: "direct", summary: "Aggiungo alla Spesa: pane.", rows: [{ name: "pane", quantity: null }], already: ["latte"] };
  it("tiene le proposte ben formate", () => {
    expect(parseProposals([good])).toEqual([good]);
  });
  it("scarta forme sbagliate e normalizza il modo", () => {
    expect(parseProposals("x")).toEqual([]);
    expect(parseProposals([{ ...good, kind: "log" }, { ...good, rows: [] }, { ...good, id: 3 }, { ...good, rows: [1] }, null])).toEqual([]);
    expect(parseProposals([{ ...good, mode: "boh", already: "x" }])[0]).toMatchObject({ mode: "confirm", already: [] });
  });
});

describe("outcomeNote", () => {
  it("ricorda al modello cosa è successo", () => {
    expect(outcomeNote("S.", "applied")).toContain("salvato");
    expect(outcomeNote("S.", "declined")).toContain("Non riproporlo");
    expect(outcomeNote("S.", "undone")).toContain("annullato");
  });
});

describe("planProposal: pasti, film, outfit", () => {
  const more: ProposalContext = {
    ...ctx,
    existingMeals: [{ date: "2026-12-17", slot: "dinner" }],
    existingMovies: [{ title: "Il tempo delle mele", year: 1980 }],
    wardrobe: [
      { id: "a", name: "Maglione blu", category: "top" },
      { id: "b", name: null, category: "shoes" },
    ],
  };
  it("propone un pasto vegano da oggi in avanti", () => {
    const r = planProposal("propose_meal", { name: "Pasta con ceci", date: "2026-12-18", slot: "dinner", prep_mode: "to_prep" }, more);
    if (!r.ok || !r.proposal) throw new Error("atteso ok");
    expect(r.proposal.kind).toBe("meal");
    expect(r.proposal.summary).toBe("Aggiungo ai Pasti, cena del 2026-12-18: Pasta con ceci (da preparare).");
  });
  it("rifiuta un momento occupato, una data passata e un momento sbagliato", () => {
    expect(planProposal("propose_meal", { name: "Zuppa", date: "2026-12-17", slot: "dinner" }, more).ok).toBe(false);
    expect(planProposal("propose_meal", { name: "Zuppa", date: "2026-12-10", slot: "lunch" }, more).ok).toBe(false);
    expect(planProposal("propose_meal", { name: "Zuppa", date: "2026-12-18", slot: "extra" }, more).ok).toBe(false);
  });
  it("un film già in lista non si propone di nuovo", () => {
    const dup = planProposal("propose_movie", { title: "Il Tempo delle Mele", year: 1980 }, more);
    expect(dup.ok && dup.proposal).toBeNull();
    const r = planProposal("propose_movie", { title: "Perfect Days", year: 2023 }, more);
    if (!r.ok || !r.proposal) throw new Error("atteso ok");
    expect(r.proposal.summary).toBe("Aggiungo ai Film da vedere: «Perfect Days» (2023).");
  });
  it("un outfit usa solo capi del Guardaroba", () => {
    const r = planProposal("propose_outfit", { date: "2026-12-20", item_ids: ["a", "b"], label: "Cena fuori" }, more);
    if (!r.ok || !r.proposal) throw new Error("atteso ok");
    expect(r.proposal.summary).toContain("Maglione blu e shoes");
    expect(planProposal("propose_outfit", { date: "2026-12-20", item_ids: ["zzz"] }, more).ok).toBe(false);
    expect(planProposal("propose_outfit", { date: "2026-12-20", item_ids: [] }, more).ok).toBe(false);
  });
});

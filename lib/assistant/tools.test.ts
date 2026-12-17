import { describe, expect, it } from "vitest";
import { defaultSections, setAccess, setAll } from "./sections";
import { MAX_TOOL_ROUNDS, extractToolCalls, followUpInput, omittedLabels, parseToolArgs, readableNow, toolOutput, toolsFor, withOmitted, writableNow } from "./tools";

describe("toolsFor", () => {
  it("di base ci sono tutte le letture e tutte le proposte", () => {
    expect(toolsFor(defaultSections()).map((t) => t.name)).toEqual([
      "get_agenda", "get_lists", "get_meals", "get_movies", "get_wardrobe",
      "propose_task", "propose_event", "propose_shopping", "propose_wishlist", "propose_meal", "propose_movie", "propose_outfit",
    ]);
  });
  it("Pasti, Film e Guardaroba seguono i loro permessi", () => {
    let cfg = setAll(defaultSections(), false);
    cfg = setAccess(cfg, "meals", { read: true, write: true });
    cfg = setAccess(cfg, "movies", { read: true });
    expect(toolsFor(cfg).map((t) => t.name)).toEqual(["get_meals", "get_movies", "propose_meal"]);
    expect(writableNow(cfg)).toEqual(["meals"]);
  });
  it("le proposte seguono «Modifica» sezione per sezione", () => {
    let cfg = setAccess(defaultSections(), "events", { write: false });
    cfg = setAccess(cfg, "wishlist", { write: false });
    for (const id of ["meals", "movies", "wardrobe"] as const) cfg = setAccess(cfg, id, { read: false });
    expect(toolsFor(cfg).map((t) => t.name)).toEqual(["get_agenda", "get_lists", "propose_task", "propose_shopping"]);
    expect(writableNow(cfg)).toEqual(["tasks", "shopping"]);
    expect(toolsFor(setAll(cfg, false))).toEqual([]);
  });
  it("senza «Modifica» ci sono solo le letture", () => {
    let cfg = defaultSections();
    for (const id of ["tasks", "events", "shopping", "wishlist", "meals", "movies", "wardrobe"] as const) cfg = setAccess(cfg, id, { write: false });
    expect(toolsFor(cfg).map((t) => t.name)).toEqual(["get_agenda", "get_lists", "get_meals", "get_movies", "get_wardrobe"]);
  });
  it("niente strumenti senza lettura", () => {
    expect(toolsFor(setAll(defaultSections(), false))).toEqual([]);
  });
  it("l'agenda basta con una sola tra Attività ed Eventi, le liste con una tra Spesa e Acquisti", () => {
    let cfg = setAll(defaultSections(), false);
    cfg = setAccess(cfg, "events", { read: true });
    expect(toolsFor(cfg).map((t) => t.name)).toEqual(["get_agenda"]);
    cfg = setAccess(setAll(defaultSections(), false), "wishlist", { read: true });
    expect(toolsFor(cfg).map((t) => t.name)).toEqual(["get_lists"]);
  });
  it("Medicine e Log non danno strumenti", () => {
    let cfg = setAll(defaultSections(), false);
    for (const id of ["medicines", "log"] as const) cfg = setAccess(cfg, id, { read: true, write: true });
    expect(toolsFor(cfg)).toEqual([]);
    expect(readableNow(cfg)).toEqual([]);
  });
  it("gli schemi sono oggetti senza proprietà in più", () => {
    for (const t of toolsFor(defaultSections())) {
      expect(t.type).toBe("function");
      expect(t.parameters).toMatchObject({ type: "object", additionalProperties: false });
    }
  });
});

describe("sezioni non consentite", () => {
  it("le nomina e avverte il modello", () => {
    const cfg = setAccess(defaultSections(), "events", { read: false });
    expect(omittedLabels(cfg, ["tasks", "events"])).toEqual(["Eventi e calendario"]);
    const out = withOmitted({ days: [] }, ["Eventi e calendario"]);
    expect(out.non_consentito).toContain("Eventi e calendario");
    expect(out.non_consentito).toContain("Non è che siano vuote");
  });
  it("non aggiunge nulla se è tutto consentito", () => {
    expect(withOmitted({ days: [] }, [])).toEqual({ days: [] });
  });
});

describe("extractToolCalls", () => {
  it("prende solo le chiamate a funzioni", () => {
    const r = {
      output: [
        { type: "reasoning", id: "rs_1" },
        { type: "function_call", id: "fc_1", call_id: "call_1", name: "get_agenda", arguments: '{"from":"2026-12-16"}' },
        { type: "function_call", call_id: "call_2", name: "get_lists" },
        { type: "message", content: [] },
        { type: "function_call", name: "x" },
      ],
    };
    expect(extractToolCalls(r)).toEqual([
      { call_id: "call_1", name: "get_agenda", arguments: '{"from":"2026-12-16"}' },
      { call_id: "call_2", name: "get_lists", arguments: "{}" },
    ]);
    expect(extractToolCalls(null)).toEqual([]);
    expect(extractToolCalls({ output: "x" })).toEqual([]);
  });
});

describe("parseToolArgs", () => {
  it("accetta solo oggetti", () => {
    expect(parseToolArgs('{"a":1}')).toEqual({ a: 1 });
    expect(parseToolArgs("[1]")).toEqual({});
    expect(parseToolArgs("non json")).toEqual({});
    expect(parseToolArgs("null")).toEqual({});
  });
});

describe("followUpInput", () => {
  it("rimanda chiamate (senza id) e risultati dopo la conversazione", () => {
    const input = [{ role: "user", content: "cosa ho domani?" }];
    const calls = [{ call_id: "call_1", name: "get_agenda", arguments: "{}" }];
    expect(followUpInput(input, calls, ['{"days":[]}'])).toEqual([
      { role: "user", content: "cosa ho domani?" },
      { type: "function_call", call_id: "call_1", name: "get_agenda", arguments: "{}" },
      { type: "function_call_output", call_id: "call_1", output: '{"days":[]}' },
    ]);
  });
});

describe("toolOutput", () => {
  it("serializza, e se è troppo lungo chiede un periodo più breve", () => {
    expect(toolOutput({ a: 1 })).toBe('{"a":1}');
    expect(toolOutput({ x: "a".repeat(30_000) })).toContain("periodo più breve");
  });
  it("i giri sono limitati", () => {
    expect(MAX_TOOL_ROUNDS).toBeGreaterThan(0);
  });
});

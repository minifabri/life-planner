import { describe, expect, it } from "vitest";
import { buildInstructions, chatModels, cleanMessages, extractText, isPlausibleApiKey, keyHint, pickDefaultModel } from "./prompt";
import { defaultSections, setAccess, setAll } from "./sections";
import { DEFAULT_ASSISTANT_SETTINGS, dotAvailable, normalizeSettings } from "./settings";

describe("buildInstructions", () => {
  const text = buildInstructions({ tone: "sintetico", sections: defaultSections(), today: "2026-12-16", timezone: "Europe/Rome" });
  it("è in italiano neutro, vegano e onesto sui limiti", () => {
    expect(text).toContain("italiano");
    expect(text).toContain("vegano");
    expect(text).toContain("Puoi solo proporre aggiunte");
    expect(text).toContain("Non dire mai che qualcosa è stato aggiunto");
    expect(text).toContain("2026-12-16");
    expect(text).toContain("neutro rispetto al genere");
  });
  it("segue il tono e nomina le sezioni consentite", () => {
    expect(text).toContain("sintetico");
    expect(text).toContain("Attività");
    expect(text).not.toContain("Medicine");
  });
  it("senza «Modifica» dice che non modifica nulla", () => {
    let cfg = defaultSections();
    for (const id of ["tasks", "events", "shopping", "wishlist", "meals", "movies", "wardrobe"] as const) cfg = setAccess(cfg, id, { write: false });
    const t = buildInstructions({ tone: "amichevole", sections: cfg, today: "2026-12-16", timezone: "Europe/Rome" });
    expect(t).toContain("Non modifichi nulla");
    expect(t).not.toContain("propose_");
  });
  it("senza sezioni leggibili dice che non ha accesso ai dati", () => {
    const none = buildInstructions({ tone: "amichevole", sections: setAll(defaultSections(), false), today: "2026-12-16", timezone: "Europe/Rome" });
    expect(none).toContain("non hai accesso ai dati");
    expect(none).not.toContain("Puoi leggere con gli strumenti");
  });
});

describe("modelli", () => {
  const models = [
    { id: "gpt-5", created: 100 },
    { id: "gpt-5-2025-08-07", created: 100 },
    { id: "gpt-5.1", created: 300 },
    { id: "gpt-realtime", created: 400 },
    { id: "text-embedding-3-small", created: 500 },
    { id: "o3", created: 200 },
    { id: "whisper-1", created: 50 },
  ];
  it("tiene solo i modelli da conversazione, i più recenti prima", () => {
    expect(chatModels(models).map((m) => m.id)).toEqual(["gpt-5.1", "o3", "gpt-5"]);
  });
  it("sceglie il più recente, o niente", () => {
    expect(pickDefaultModel(models)).toBe("gpt-5.1");
    expect(pickDefaultModel([{ id: "whisper-1", created: 1 }])).toBeNull();
  });
});

describe("chiave API", () => {
  it("riconosce la forma e ne dà le ultime cifre", () => {
    expect(isPlausibleApiKey("sk-proj-abcdefghijklmnopqrstuvwxyz0123")).toBe(true);
    expect(isPlausibleApiKey("  sk-abcdefghijklmnopqrstuvwxyz  ")).toBe(true);
    expect(isPlausibleApiKey("sk-corta")).toBe(false);
    expect(isPlausibleApiKey("Bearer sk-abcdefghijklmnopqrstuvwxyz")).toBe(false);
    expect(keyHint(" sk-abcdefghijklmnopqrstuvwxyz1234 ")).toBe("1234");
  });
});

describe("extractText", () => {
  it("unisce il testo dei messaggi e ignora il resto", () => {
    const r = { output: [{ type: "reasoning", summary: [] }, { type: "message", content: [{ type: "output_text", text: "Ciao " }, { type: "output_text", text: "mondo" }] }] };
    expect(extractText(r)).toBe("Ciao mondo");
    expect(extractText(null)).toBe("");
    expect(extractText({ output: "x" })).toBe("");
  });
});

describe("cleanMessages", () => {
  it("scarta ruoli ignoti e testi vuoti, limita lunghezza e numero", () => {
    const raw = [
      { role: "system", content: "no" },
      { role: "user", content: "  " },
      { role: "user", content: "a".repeat(5000) },
      { role: "assistant", content: "ok" },
      { role: "user", content: "domanda" },
    ];
    const out = cleanMessages(raw);
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(out[0].content).toHaveLength(4000);
    const many = Array.from({ length: 50 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
    expect(cleanMessages(many).length).toBeLessThanOrEqual(20);
  });
  it("inizia e finisce con un messaggio di chi scrive, altrimenti niente", () => {
    expect(cleanMessages([{ role: "assistant", content: "ciao" }])).toEqual([]);
    expect(cleanMessages([{ role: "user", content: "ciao" }, { role: "assistant", content: "eh" }])).toEqual([]);
    expect(cleanMessages("x")).toEqual([]);
  });
});

describe("normalizeSettings", () => {
  it("senza riga è tutto spento, nessun dot", () => {
    const s = normalizeSettings(null);
    expect(s).toEqual({ ...DEFAULT_ASSISTANT_SETTINGS, sections: defaultSections() });
    expect(dotAvailable(s)).toBe(false);
  });
  it("legge una riga e ripulisce i valori strani", () => {
    const s = normalizeSettings({ enabled: true, consented_at: "2026-12-16T10:00:00Z", key_hint: "1234", model: "gpt-5", tone: "boh", dot_side: "left", proactive: true });
    expect(s.tone).toBe("amichevole");
    expect(s.dot_side).toBe("left");
    expect(dotAvailable(s)).toBe(true);
  });
  it("il dot richiede consenso, acceso, chiave e modello", () => {
    const ok = { enabled: true, consented_at: "x", key_hint: "1234", model: "gpt-5" };
    expect(dotAvailable(normalizeSettings(ok))).toBe(true);
    for (const k of ["enabled", "consented_at", "key_hint", "model"]) {
      expect(dotAvailable(normalizeSettings({ ...ok, [k]: k === "enabled" ? false : null }))).toBe(false);
    }
  });
});

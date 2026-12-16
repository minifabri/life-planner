import { describe, expect, it } from "vitest";
import { ASSISTANT_SECTIONS, defaultSections, normalizeSections, sectionsWith, setAccess, setAll } from "./sections";

describe("defaultSections", () => {
  it("accende tutto tranne le sezioni sensibili, con conferma", () => {
    const d = defaultSections();
    for (const s of ASSISTANT_SECTIONS) {
      expect(d[s.id].mode).toBe("confirm");
      expect(d[s.id].read).toBe(!s.sensitive);
      expect(d[s.id].write).toBe(!s.sensitive);
    }
    expect(d.tasks).toEqual({ read: true, write: true, mode: "confirm" });
    expect(d.medicines.read).toBe(false);
    expect(d.log.read).toBe(false);
  });
});

describe("normalizeSections", () => {
  it("accetta valori mancanti o sporchi", () => {
    expect(normalizeSections(null)).toEqual(defaultSections());
    expect(normalizeSections("x")).toEqual(defaultSections());
    const n = normalizeSections({ tasks: { read: false }, shopping: { mode: "direct" }, events: "no", ignota: { read: true } });
    expect(n.tasks).toEqual({ read: false, write: false, mode: "confirm" });
    expect(n.shopping).toEqual({ read: true, write: true, mode: "direct" });
    expect(n.events).toEqual(defaultSections().events);
    expect(Object.keys(n)).toHaveLength(ASSISTANT_SECTIONS.length);
  });
  it("non lascia modificare ciò che non si legge", () => {
    expect(normalizeSections({ wishlist: { read: false, write: true } }).wishlist.write).toBe(false);
  });
});

describe("setAccess", () => {
  it("spegnere la lettura spegne la modifica", () => {
    const n = setAccess(defaultSections(), "tasks", { read: false });
    expect(n.tasks).toEqual({ read: false, write: false, mode: "confirm" });
  });
  it("accendere la modifica accende la lettura", () => {
    const n = setAccess(defaultSections(), "log", { write: true });
    expect(n.log.read).toBe(true);
    expect(n.log.write).toBe(true);
  });
  it("cambia il modo senza toccare gli altri permessi", () => {
    const n = setAccess(defaultSections(), "shopping", { mode: "direct" });
    expect(n.shopping).toEqual({ read: true, write: true, mode: "direct" });
    expect(n.tasks.mode).toBe("confirm");
  });
});

describe("setAll / sectionsWith", () => {
  it("accende e spegne tutto", () => {
    expect(sectionsWith(setAll(defaultSections(), true), "write")).toHaveLength(ASSISTANT_SECTIONS.length);
    expect(sectionsWith(setAll(defaultSections(), false), "read")).toEqual([]);
  });
  it("elenca le sezioni leggibili di base", () => {
    expect(sectionsWith(defaultSections(), "read")).not.toContain("medicines");
    expect(sectionsWith(defaultSections(), "read")).toContain("tasks");
  });
});

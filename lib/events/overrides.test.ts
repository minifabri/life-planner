import { describe, expect, it } from "vitest";
import type { EventException, EventOverride, EventRow, OccurrenceOverride } from "../supabase/types";
import {
  applyOverrides,
  canOverride,
  canOverrideOccurrences,
  canOverrideTime,
  currentOverrideRow,
  mergeOccurrenceOverrides,
  occurrenceOverrideOf,
  overrideIdsMovedInto,
  overrideRow,
  retimedOverrideRow,
  touchedByOccurrences,
} from "./overrides";

function event(over: Partial<EventRow> = {}): EventRow {
  return {
    id: "e1",
    title: "Call con cliente",
    notes: "Link sul calendario",
    location: "Meet",
    start_at: "2026-12-03T09:00:00.000Z",
    end_at: "2026-12-03T10:00:00.000Z",
    all_day: false,
    start_date: null,
    end_date: null,
    tz: "Europe/Rome",
    rrule: null,
    area_id: "lavoro",
    attention: "low",
    source: "gcal",
    kind: "event",
    gcal_calendar_id: "c",
    gcal_event_id: "g",
    gcal_etag: "v1",
    icloud_calendar_id: null,
    icloud_href: null,
    icloud_etag: null,
    lesson: null,
    is_private: false,
    deleted_at: null,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    ...over,
  } as EventRow;
}

function override(over: Partial<EventOverride> = {}): EventOverride {
  return { id: "o1", event_id: "e1", changed: [], title: null, notes: null, location: null, start_at: null, end_at: null, area_id: null, attention: null, base_etag: "v1", ...over };
}

describe("applyOverrides", () => {
  it("senza modifiche restituisce gli stessi eventi", () => {
    const events = [event()];
    expect(applyOverrides(events, [])).toBe(events);
  });

  it("applica solo i campi in `changed` e conserva l'originale", () => {
    const [e] = applyOverrides([event()], [override({ changed: ["notes", "time"], notes: "Nuova descrizione", start_at: "2026-12-03T10:30:00.000Z", end_at: "2026-12-03T11:00:00.000Z", title: "ignorato" })]);
    expect(e.title).toBe("Call con cliente");
    expect(e.notes).toBe("Nuova descrizione");
    expect(e.start_at).toBe("2026-12-03T10:30:00.000Z");
    expect(e.override?.changed).toEqual(["notes", "time"]);
    expect(e.override?.original).toMatchObject({ notes: "Link sul calendario", start_at: "2026-12-03T09:00:00.000Z" });
    expect(e.override?.stale).toBe(false);
  });

  it("si può svuotare una nota o togliere l'area", () => {
    const [e] = applyOverrides([event()], [override({ changed: ["notes", "area"], notes: "", area_id: null })]);
    expect(e.notes).toBeNull();
    expect(e.area_id).toBeNull();
  });

  it("l'orario non si applica a una serie né a un evento di tutto il giorno", () => {
    const o = override({ changed: ["time", "title"], title: "Nuovo", start_at: "2026-12-03T12:00:00.000Z", end_at: null });
    const [serie] = applyOverrides([event({ rrule: "FREQ=WEEKLY" })], [o]);
    expect(serie.start_at).toBe("2026-12-03T09:00:00.000Z");
    expect(serie.title).toBe("Nuovo");
    expect(serie.override?.changed).toEqual(["title"]);
  });

  it("segnala quando l'evento originale è cambiato dopo la modifica", () => {
    const [e] = applyOverrides([event({ gcal_etag: "v2" })], [override({ changed: ["title"], title: "Mio" })]);
    expect(e.override?.stale).toBe(true);
  });

  it("non tocca gli eventi dell'app, le lezioni e quelli condivisi", () => {
    const o = override({ changed: ["title"], title: "Mio" });
    expect(applyOverrides([event({ source: "app" })], [o])[0].title).toBe("Call con cliente");
    expect(applyOverrides([event({ source: "imayoga" })], [o])[0].title).toBe("Call con cliente");
    expect(canOverride({ source: "icloud" })).toBe(true);
    expect(canOverride({ source: "gcal", foreign: true } as Pick<EventRow, "source" | "foreign">)).toBe(false);
  });
});

describe("overrideRow", () => {
  const original = fieldsOf();
  function fieldsOf() {
    const e = event();
    return { title: e.title, notes: e.notes, location: e.location, start_at: e.start_at, end_at: e.end_at, area_id: e.area_id, attention: e.attention };
  }
  const same = { title: original.title, notes: original.notes ?? "", location: original.location ?? "", start_at: original.start_at, end_at: original.end_at, area_id: original.area_id, attention: original.attention };

  it("senza differenze non c'è nulla da salvare", () => {
    expect(overrideRow(original, same, true)).toBeNull();
  });

  it("salva solo ciò che differisce", () => {
    const row = overrideRow(original, { ...same, notes: "  Nuova  ", start_at: "2026-12-03T10:00:00.000Z", end_at: "2026-12-03T11:00:00.000Z" }, true);
    expect(row).toMatchObject({ changed: ["notes", "time"], notes: "Nuova", start_at: "2026-12-03T10:00:00.000Z", title: null, area_id: null });
  });

  it("scegliere «nessuna area» è una modifica", () => {
    expect(overrideRow(original, { ...same, area_id: null }, true)?.changed).toEqual(["area"]);
  });

  it("l'orario si ignora se non si può cambiare", () => {
    expect(overrideRow(original, { ...same, start_at: "2026-12-03T10:00:00.000Z" }, false)).toBeNull();
    expect(canOverrideTime({ rrule: null, all_day: false, start_at: "x" })).toBe(true);
    expect(canOverrideTime({ rrule: "FREQ=DAILY", all_day: false, start_at: "x" })).toBe(false);
  });

  it("un titolo vuoto non cambia il titolo", () => {
    expect(overrideRow(original, { ...same, title: "   " }, true)).toBeNull();
  });
});

describe("spostare e ridimensionare un evento esterno", () => {
  it("salva solo l'orario nuovo, partendo dall'originale", () => {
    const row = retimedOverrideRow(event(), "2026-12-03T10:30:00.000Z", "2026-12-03T11:30:00.000Z");
    expect(row).toMatchObject({ changed: ["time"], start_at: "2026-12-03T10:30:00.000Z", end_at: "2026-12-03T11:30:00.000Z", title: null, notes: null });
  });

  it("rimettere l'orario originale toglie la modifica", () => {
    const [moved] = applyOverrides([event()], [override({ changed: ["time"], start_at: "2026-12-03T10:30:00.000Z", end_at: "2026-12-03T11:30:00.000Z" })]);
    expect(retimedOverrideRow(moved, "2026-12-03T09:00:00.000Z", "2026-12-03T10:00:00.000Z")).toBeNull();
  });

  it("un secondo spostamento conserva le altre modifiche", () => {
    const [edited] = applyOverrides([event()], [override({ changed: ["title", "time"], title: "Mio", start_at: "2026-12-03T10:30:00.000Z", end_at: "2026-12-03T11:30:00.000Z" })]);
    const row = retimedOverrideRow(edited, "2026-12-03T14:00:00.000Z", "2026-12-03T15:00:00.000Z");
    expect(row).toMatchObject({ changed: ["title", "time"], title: "Mio", start_at: "2026-12-03T14:00:00.000Z" });
  });

  it("per Annulla si ricostruisce la modifica com'era", () => {
    const [edited] = applyOverrides([event()], [override({ changed: ["time"], start_at: "2026-12-03T10:30:00.000Z", end_at: "2026-12-03T11:30:00.000Z" })]);
    expect(currentOverrideRow(edited)).toMatchObject({ changed: ["time"], start_at: "2026-12-03T10:30:00.000Z" });
    expect(currentOverrideRow(event())).toBeNull();
  });
});

describe("eventi spostati dentro una finestra che non tocca la data originale", () => {
  const moved = (event_id: string, start_at: string | null, changed: EventOverride["changed"] = ["time"]) => override({ id: `o-${event_id}`, event_id, changed, start_at });
  const from = "2026-12-01T00:00:00.000Z";
  const until = "2026-12-08T00:00:00.000Z";

  it("aggiunge gli eventi la cui modifica porta l'inizio nella finestra", () => {
    const list = [moved("a", "2026-12-04T08:00:00+00:00"), moved("b", "2026-12-20T08:00:00+00:00"), moved("c", "2026-12-08T00:00:00.000Z")];
    expect(overrideIdsMovedInto(list, new Set(), from, until)).toEqual(["a"]);
  });

  it("salta quelli già letti e le modifiche senza orario", () => {
    const list = [moved("a", "2026-12-04T08:00:00Z"), moved("b", "2026-12-04T08:00:00Z", ["title"]), moved("c", null)];
    expect(overrideIdsMovedInto(list, new Set(["a"]), from, until)).toEqual([]);
  });
});

describe("spostamento di una singola occorrenza (D81)", () => {
  const occ = (patch: Partial<OccurrenceOverride> = {}): OccurrenceOverride => ({
    id: "x1", event_id: "e1", original_start: "2026-12-07T09:00:00.000Z", new_start_at: "2026-12-09T13:00:00.000Z", new_end_at: "2026-12-09T14:00:00.000Z", base_etag: "v1", updated_at: "2026-12-03T08:00:00Z", ...patch,
  });
  const ex = (patch: Partial<EventException> = {}): EventException => ({ id: "s1", event_id: "e1", original_start: "2026-12-07T09:00:00+00:00", cancelled: false, new_start_at: null, new_end_at: null, ...patch });

  it("diventa un'eccezione della serie, con l'id `occ:` che la riconosce", () => {
    expect(mergeOccurrenceOverrides([], [occ()])).toEqual([
      { id: "occ:x1", event_id: "e1", original_start: "2026-12-07T09:00:00.000Z", cancelled: false, new_start_at: "2026-12-09T13:00:00.000Z", new_end_at: "2026-12-09T14:00:00.000Z" },
    ]);
  });

  it("prende il posto dell'eccezione della fonte per la stessa occorrenza e lascia le altre", () => {
    const merged = mergeOccurrenceOverrides([ex(), ex({ id: "s2", original_start: "2026-12-14T09:00:00.000Z", cancelled: true })], [occ()]);
    expect(merged.map((m) => m.id).sort()).toEqual(["occ:x1", "s2"]);
  });

  it("senza spostamenti restituisce le stesse eccezioni", () => {
    const list = [ex()];
    expect(mergeOccurrenceOverrides(list, [])).toBe(list);
  });

  it("l'ultima modifica di una serie conta anche gli spostamenti delle occorrenze", () => {
    const events = [{ id: "e1", updated_at: "2026-12-01T00:00:00Z" }, { id: "e2", updated_at: "2026-12-01T00:00:00Z" }];
    expect(touchedByOccurrences(events, [occ()]).map((e) => e.updated_at)).toEqual(["2026-12-03T08:00:00Z", "2026-12-01T00:00:00Z"]);
  });

  it("trova lo spostamento di un'occorrenza dal suo inizio originale", () => {
    expect(occurrenceOverrideOf([occ()], "e1", new Date("2026-12-07T09:00:00Z"))?.id).toBe("x1");
    expect(occurrenceOverrideOf([occ()], "e1", new Date("2026-12-14T09:00:00Z"))).toBeUndefined();
  });

  it("solo le serie esterne con orario, non riservate", () => {
    const base = { source: "gcal", rrule: "FREQ=WEEKLY", all_day: false, start_at: "2026-12-07T09:00:00Z", is_private: false } as const;
    expect(canOverrideOccurrences(base)).toBe(true);
    expect(canOverrideOccurrences({ ...base, rrule: null })).toBe(false);
    expect(canOverrideOccurrences({ ...base, source: "app" })).toBe(false);
    expect(canOverrideOccurrences({ ...base, all_day: true })).toBe(false);
  });
});

describe("eventi trasformati in attività o promemoria (D84)", () => {
  it("un evento esterno nascosto non si vede, anche senza altre modifiche", () => {
    expect(applyOverrides([event(), event({ id: "e2" })], [override({ hidden: true })]).map((e) => e.id)).toEqual(["e2"]);
  });

  it("un evento dell'app non si nasconde da qui", () => {
    expect(applyOverrides([event({ source: "app" })], [override({ hidden: true })])).toHaveLength(1);
  });

  it("un'occorrenza nascosta diventa un'eccezione cancellata", () => {
    const hidden: OccurrenceOverride = { id: "x2", event_id: "e1", original_start: "2026-12-07T09:00:00.000Z", new_start_at: "2026-12-07T09:00:00.000Z", new_end_at: null, base_etag: "v1", hidden: true };
    expect(mergeOccurrenceOverrides([], [hidden])).toEqual([
      { id: "occ:x2", event_id: "e1", original_start: "2026-12-07T09:00:00.000Z", cancelled: true, new_start_at: null, new_end_at: null },
    ]);
  });

  it("un evento nascosto e spostato non si legge in un'altra finestra", () => {
    const o = override({ hidden: true, changed: ["time"], start_at: "2026-12-20T09:00:00.000Z" });
    expect(overrideIdsMovedInto([o], new Set(), "2026-12-19T00:00:00Z", "2026-12-21T00:00:00Z")).toEqual([]);
  });
});

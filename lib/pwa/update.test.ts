import { describe, expect, it } from "vitest";
import { nextUpdateState, shouldReload, updateMessage } from "./update";

describe("nextUpdateState", () => {
  it("versione trovata → in download → pronta", () => {
    const found = nextUpdateState("idle", { type: "found" }, true);
    expect(found).toBe("downloading");
    expect(nextUpdateState(found, { type: "activated" }, true)).toBe("ready");
  });

  it("alla prima installazione non c'è niente da sostituire", () => {
    expect(nextUpdateState("idle", { type: "found" }, false)).toBe("idle");
    expect(nextUpdateState("idle", { type: "activated" }, false)).toBe("idle");
  });

  it("se il download non riesce si torna a prima, senza messaggio", () => {
    expect(nextUpdateState("downloading", { type: "failed" }, true)).toBe("idle");
    expect(nextUpdateState("ready", { type: "failed" }, true)).toBe("ready");
  });

  it("una versione trovata dopo una già pronta non torna indietro", () => {
    expect(nextUpdateState("ready", { type: "found" }, true)).toBe("ready");
  });
});

describe("shouldReload", () => {
  it("pronta: ricarica se non si sta scrivendo, se l'app non è in vista o se è stato chiesto", () => {
    expect(shouldReload("ready", { hidden: false, editing: false, requested: false })).toBe(true);
    expect(shouldReload("ready", { hidden: true, editing: true, requested: false })).toBe(true);
    expect(shouldReload("ready", { hidden: false, editing: true, requested: true })).toBe(true);
  });

  it("aspetta mentre si scrive, e finché non è pronta", () => {
    expect(shouldReload("ready", { hidden: false, editing: true, requested: false })).toBe(false);
    expect(shouldReload("downloading", { hidden: false, editing: false, requested: true })).toBe(false);
    expect(shouldReload("idle", { hidden: true, editing: false, requested: true })).toBe(false);
  });
});

describe("updateMessage", () => {
  it("niente messaggio senza versione nuova", () => {
    expect(updateMessage("idle", false)).toBeNull();
  });

  it("in download e pronta, con Aggiorna", () => {
    expect(updateMessage("downloading", false)).toEqual({ text: "C’è una versione nuova dell’app: la sto scaricando.", action: "Aggiorna" });
    expect(updateMessage("ready", false)).toEqual({ text: "C’è una versione nuova: tocca per aggiornare.", action: "Aggiorna" });
  });

  it("dopo Aggiorna, mentre scarica, dice che aspetta", () => {
    expect(updateMessage("downloading", true)).toEqual({ text: "Aggiorno appena la versione nuova è pronta…", action: null });
  });
});

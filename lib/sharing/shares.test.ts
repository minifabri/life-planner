import { describe, expect, it } from "vitest";
import {
  applyShares,
  canShareTask,
  canUndoShare,
  doneBy,
  incomingRequests,
  isForeign,
  planShareReminders,
  receivedShare,
  shareAnswerMessage,
  shareMessage,
  shareSummary,
  sharedWith,
  type Share,
} from "./shares";

const TZ = "Europe/Rome";

const share = (over: Partial<Share>): Share => ({
  id: "s1",
  direction: "incoming",
  other_id: "ada",
  name: "Ada",
  email: "ada@esempio.it",
  target_type: "event",
  target_id: "e1",
  role: "view",
  status: "accepted",
  title: "Teatro",
  start_at: "2026-11-30T20:00:00Z",
  all_day: false,
  start_date: null,
  tz: TZ,
  recipient_area_id: null,
  recipient_attention: null,
  created_at: "2026-11-30T08:00:00Z",
  acted_at: null,
  ...over,
});

const event = (over: Partial<{ id: string; area_id: string | null; attention: "low" | "medium" | "high"; owner_id: string }>) => ({
  id: "e1",
  area_id: "area-di-ada",
  attention: "medium" as const,
  owner_id: "ada",
  ...over,
});

describe("applyShares", () => {
  it("a chi riceve dà la sua area e la sua attenzione, e dice da chi arriva", () => {
    const [row] = applyShares([event({})], [share({ recipient_area_id: "svago", recipient_attention: "high" })], "event", "bea");
    expect(row.area_id).toBe("svago");
    expect(row.attention).toBe("high");
    expect(row.shared_from).toEqual({ shareId: "s1", personId: "ada", name: "Ada", email: "ada@esempio.it" });
    expect(row.foreign).toBe(true);
  });

  it("senza scelte: nessuna area e l'attenzione dell'evento", () => {
    const [row] = applyShares([event({})], [share({})], "event", "bea");
    expect(row.area_id).toBeNull();
    expect(row.attention).toBe("medium");
  });

  it("una riga di altri senza condivisione nota perde l'area del proprietario", () => {
    const [row] = applyShares([event({})], [share({ target_id: "altro" })], "event", "bea");
    expect(row.area_id).toBeNull();
    expect(row.shared_from).toBeUndefined();
    expect(row.foreign).toBe(true);
    // Anche senza nessuna condivisione nota (cache vuota, niente rete).
    expect(applyShares([event({})], [], "event", "bea")[0].foreign).toBe(true);
  });

  it("a chi condivide dice con chi, solo per chi ha accettato", () => {
    const shares = [
      share({ id: "s1", direction: "outgoing", other_id: "bea", name: "Bea", email: "bea@esempio.it" }),
      share({ id: "s2", direction: "outgoing", other_id: "cleo", name: null, email: "cleo@esempio.it", status: "pending" }),
    ];
    const [row] = applyShares([event({ owner_id: "ada" })], shares, "event", "ada");
    expect(row.area_id).toBe("area-di-ada");
    expect(row.shared_with?.map((p) => p.personId)).toEqual(["bea"]);
  });

  it("le righe mie non condivise restano identiche, anche senza owner_id (create offline)", () => {
    const mine = event({ owner_id: undefined });
    expect(applyShares([mine], [share({ target_id: "altro" })], "event", "ada")[0]).toBe(mine);
    expect(applyShares([mine], [], "event", "ada")[0]).toBe(mine);
  });

  it("ignora gli altri tipi e le condivisioni non accettate", () => {
    const [row] = applyShares([event({})], [share({ target_type: "task" }), share({ status: "pending" })], "event", "bea");
    expect(row.shared_from).toBeUndefined();
  });
});

describe("selezioni", () => {
  const rows = [
    share({ id: "a", status: "pending", created_at: "2026-11-30T09:00:00Z" }),
    share({ id: "b", status: "pending", created_at: "2026-11-29T09:00:00Z" }),
    share({ id: "c", status: "accepted" }),
    share({ id: "d", direction: "outgoing", status: "pending", name: "Zoe", target_id: "e9" }),
    share({ id: "e", direction: "outgoing", status: "accepted", name: "Bea", target_id: "e9" }),
    share({ id: "f", direction: "outgoing", status: "revoked", name: "Cleo", target_id: "e9" }),
  ];

  it("le richieste ricevute, dalla più vecchia", () => {
    expect(incomingRequests(rows).map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("con chi condivido, in attesa o accettata, per nome", () => {
    expect(sharedWith(rows, "event", "e9").map((s) => s.id)).toEqual(["e", "d"]);
  });

  it("la condivisione con cui una cosa arriva a me", () => {
    expect(receivedShare(rows, "event", "e1")?.id).toBe("c");
    expect(receivedShare(rows, "event", "e9")).toBeNull();
  });
});

describe("isForeign", () => {
  it("vero solo per righe con un altro proprietario", () => {
    expect(isForeign({ owner_id: "ada" }, "bea")).toBe(true);
    expect(isForeign({ owner_id: "bea" }, "bea")).toBe(false);
    expect(isForeign({}, "bea")).toBe(false);
    expect(isForeign({ owner_id: "ada" }, null)).toBe(false);
  });
});

describe("shareSummary", () => {
  it("stasera, domani, un giorno della settimana, tutto il giorno", () => {
    expect(shareSummary(share({ start_at: "2026-11-30T20:00:00Z" }), "2026-11-30", TZ)).toBe("Teatro, stasera alle 21");
    expect(shareSummary(share({ start_at: "2026-11-30T09:30:00Z" }), "2026-11-30", TZ)).toBe("Teatro, oggi alle 10:30");
    expect(shareSummary(share({ start_at: "2026-12-01T08:00:00Z" }), "2026-11-30", TZ)).toBe("Teatro, domani alle 9");
    expect(shareSummary(share({ start_at: "2026-12-03T18:15:00Z" }), "2026-11-30", TZ)).toBe("Teatro, giovedì alle 19:15");
    expect(shareSummary(share({ all_day: true, start_at: null, start_date: "2026-12-05" }), "2026-11-30", TZ)).toBe("Teatro, sabato, tutto il giorno");
  });

  it("attività: giorno e ora, solo giorno, scadenza", () => {
    const task = { title: "Regalo per Cleo", start_at: null, all_day: null, start_date: null };
    expect(shareSummary({ ...task, task_date: "2026-12-01", task_time: "18:00:00" }, "2026-11-30", TZ)).toBe("Regalo per Cleo, domani alle 18");
    expect(shareSummary({ ...task, task_date: "2026-11-30", task_time: null }, "2026-11-30", TZ)).toBe("Regalo per Cleo, oggi");
    expect(shareSummary({ ...task, due_date: "2026-12-04" }, "2026-11-30", TZ)).toBe("Regalo per Cleo, entro venerdì");
  });

  it("senza data, solo il titolo", () => {
    expect(shareSummary(share({ start_at: null, all_day: null }), "2026-11-30", TZ)).toBe("Teatro");
  });
});

describe("messaggi", () => {
  it("dopo Condividi", () => {
    expect(shareMessage("sent", { name: "Bea", email: "b@x.it" })).toBe("Richiesta inviata a Bea. Vedrà l’evento quando accetta.");
    expect(shareMessage("sent", { name: "Bea", email: "b@x.it" }, "task")).toBe("Richiesta inviata a Bea. Vedrà l’attività quando accetta.");
    expect(shareMessage("already", { name: null, email: "b@x.it" })).toBe("b@x.it vede già l’evento.");
    expect(shareMessage("network", { name: "Bea", email: "b@x.it" })).toMatch(/connessione/);
  });

  it("dopo una risposta, con Annulla tranne che sull'Annulla", () => {
    expect(shareAnswerMessage("accept", share({}))).toBe("«Teatro» adesso è anche nella tua agenda.");
    expect(shareAnswerMessage("decline", share({}))).toBe("Rifiutato. Non te lo riproponiamo.");
    expect(shareAnswerMessage("revoke", share({ name: "Bea" }))).toBe("Non condividi più «Teatro» con Bea.");
    expect(canUndoShare("leave")).toBe(true);
    expect(canUndoShare("undo")).toBe(false);
  });
});

describe("planShareReminders", () => {
  const from = new Date("2026-11-30T09:00:00Z");
  const to = new Date("2026-11-30T09:10:00Z");
  const base = { title: "Teatro", start_at: "2026-11-30T20:00:00Z", all_day: false, start_date: null, name: "Ada", email: "ada@esempio.it" };

  it("una notifica per richiesta ricevuta, con il titolo, e una per richiesta accettata", () => {
    const out = planShareReminders(
      { incoming: [{ ...base, id: "s1", at: "2026-11-30T09:05:00Z" }], accepted: [{ ...base, id: "s2", name: "Bea", at: "2026-11-30T09:06:00Z" }] },
      from,
      to,
      TZ,
      (at) => at,
    );
    expect(out.map((r) => [r.key, r.title, r.body])).toEqual([
      ["share:s1", "Ada vuole condividere con te", "Teatro, stasera alle 21"],
      ["share-ok:s2", "Condivisione accettata", "Bea ha accettato: Teatro"],
    ]);
  });

  it("fuori dall'intervallo, o spostata dalla fascia di silenzio, non parte ora", () => {
    const later = new Date("2026-11-30T12:00:00Z");
    expect(planShareReminders({ incoming: [{ ...base, id: "s1", at: "2026-11-30T08:00:00Z" }], accepted: [] }, from, to, TZ, (at) => at)).toEqual([]);
    expect(planShareReminders({ incoming: [{ ...base, id: "s1", at: "2026-11-30T09:05:00Z" }], accepted: [] }, from, to, TZ, () => later)).toEqual([]);
  });
});

describe("doneBy", () => {
  const ada = { shareId: "s1", personId: "ada", name: "Ada", email: "a@x.it" };
  it("dice chi l'ha fatta, se non sono io", () => {
    expect(doneBy({ status: "done", completed_by: "ada", shared_from: ada }, "bea")).toBe("Fatta da Ada");
    expect(doneBy({ status: "done", completed_by: "ada", shared_with: [ada] }, "bea")).toBe("Fatta da Ada");
    expect(doneBy({ status: "done", completed_by: "cleo", shared_from: ada }, "bea")).toBe("Fatta da un’altra persona");
  });
  it("niente se l'ho fatta io, se è da fare o se non si sa", () => {
    expect(doneBy({ status: "done", completed_by: "bea" }, "bea")).toBeNull();
    expect(doneBy({ status: "open", completed_by: "ada", shared_from: ada }, "bea")).toBeNull();
    expect(doneBy({ status: "done", completed_by: null }, "bea")).toBeNull();
  });
});

describe("canShareTask", () => {
  const base = { source: "manual", recurrence_id: null, is_private: false, status: "open", deleted_at: null };
  it("a mano o da un modello sì; pasti, ricorrenze, riservate, scartate no", () => {
    expect(canShareTask(base)).toBe(true);
    expect(canShareTask({ ...base, source: "template" })).toBe(true);
    expect(canShareTask({ ...base, status: "done" })).toBe(true);
    expect(canShareTask({ ...base, source: "meal" })).toBe(false);
    expect(canShareTask({ ...base, source: "laundry" })).toBe(false);
    expect(canShareTask({ ...base, recurrence_id: "r1" })).toBe(false);
    expect(canShareTask({ ...base, is_private: true })).toBe(false);
    expect(canShareTask({ ...base, status: "dismissed" })).toBe(false);
  });
});

describe("messaggi per le liste", () => {
  it("Spesa invece di agenda", () => {
    expect(shareAnswerMessage("accept", share({ target_type: "list", title: "Cena di sabato" }))).toBe("«Cena di sabato» adesso è nella tua Spesa.");
    expect(shareAnswerMessage("leave", share({ target_type: "list", title: "Cena di sabato" }))).toBe("«Cena di sabato» non è più nella tua Spesa.");
    expect(shareMessage("sent", { name: "Bea", email: "b@x.it" }, "list")).toBe("Richiesta inviata a Bea. Vedrà la lista quando accetta.");
  });
});

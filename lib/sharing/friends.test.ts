import { describe, expect, it } from "vitest";
import {
  answerMessage,
  canUndo,
  displayName,
  emailProblem,
  groupConnections,
  initial,
  planFriendReminders,
  requestMessage,
  type Connection,
} from "./friends";

const row = (over: Partial<Connection>): Connection => ({
  id: "c1",
  kind: "friend",
  other_id: "u1",
  name: null,
  email: "x@esempio.it",
  created_at: "2026-11-30T08:00:00Z",
  responded_at: null,
  ...over,
});

describe("displayName e initial", () => {
  it("usa il nome, altrimenti l'email", () => {
    expect(displayName({ name: "Fabrizia", email: "f@esempio.it" })).toBe("Fabrizia");
    expect(displayName({ name: "  ", email: "f@esempio.it" })).toBe("f@esempio.it");
    expect(displayName({ name: null, email: "f@esempio.it" })).toBe("f@esempio.it");
  });
  it("iniziale maiuscola", () => {
    expect(initial({ name: "élodie", email: "e@x.it" })).toBe("É");
    expect(initial({ name: null, email: "marco@x.it" })).toBe("M");
  });
});

describe("groupConnections", () => {
  it("divide per sezione e ordina", () => {
    const groups = groupConnections([
      row({ id: "a", kind: "friend", name: "Zoe" }),
      row({ id: "b", kind: "friend", name: "anna" }),
      row({ id: "c", kind: "incoming", created_at: "2026-11-30T09:00:00Z" }),
      row({ id: "d", kind: "incoming", created_at: "2026-11-29T09:00:00Z" }),
      row({ id: "e", kind: "outgoing", created_at: "2026-11-28T09:00:00Z" }),
      row({ id: "f", kind: "outgoing", created_at: "2026-11-30T09:00:00Z" }),
      row({ id: "g", kind: "blocked" }),
      row({ id: "h", kind: "declined" }),
      row({ id: "i", kind: "removed" }),
    ]);
    expect(groups.friends.map((r) => r.id)).toEqual(["b", "a"]);
    expect(groups.incoming.map((r) => r.id)).toEqual(["d", "c"]);
    expect(groups.outgoing.map((r) => r.id)).toEqual(["f", "e"]);
    expect(groups.blocked.map((r) => r.id)).toEqual(["g"]);
  });
});

describe("emailProblem", () => {
  it("rifiuta email incomplete e la propria", () => {
    expect(emailProblem("marco@", null)).toBe(requestMessage("invalid"));
    expect(emailProblem(" Bibi@Esempio.it ", "bibi@esempio.it")).toBe(requestMessage("self"));
    expect(emailProblem("marco@esempio.it", "bibi@esempio.it")).toBeNull();
  });
});

describe("messaggi", () => {
  it("«inviata» non dice se l'account esiste", () => {
    expect(requestMessage("sent")).toMatch(/^Richiesta inviata/);
  });
  it("testi neutri, con il nome", () => {
    const c = { name: "Marco", email: "m@x.it" };
    expect(answerMessage("accept", c)).toBe("Tu e Marco adesso siete amici.");
    expect(answerMessage("block", c)).toBe("Hai bloccato Marco: non può più mandarti richieste.");
    expect(answerMessage("remove", c)).toBe("Marco non è più tra i tuoi amici.");
  });
  it("si annullano solo le risposte e le modifiche alle amicizie", () => {
    expect(canUndo("accept")).toBe(true);
    expect(canUndo("remove")).toBe(true);
    expect(canUndo("withdraw")).toBe(false);
    expect(canUndo("unblock")).toBe(false);
  });
});

describe("planFriendReminders", () => {
  const from = new Date("2026-11-30T10:00:00Z");
  const to = new Date("2026-11-30T10:10:00Z");
  const none = (d: Date) => d;

  it("una notifica per richiesta ricevuta e per richiesta accettata, nell'intervallo", () => {
    const out = planFriendReminders(
      {
        incoming: [
          { id: "r1", name: "Fabrizia", email: "f@x.it", at: "2026-11-30T10:05:00Z" },
          { id: "r2", name: null, email: "old@x.it", at: "2026-11-30T09:00:00Z" },
        ],
        accepted: [{ id: "r3", name: null, email: "marco@x.it", at: "2026-11-30T10:10:00Z" }],
      },
      from,
      to,
      none,
    );
    expect(out).toEqual([
      {
        key: "friend:r1",
        targetId: "r1",
        fireAt: new Date("2026-11-30T10:05:00Z"),
        title: "Richiesta di amicizia",
        body: "Fabrizia vuole aggiungerti agli amici",
        url: "/today",
      },
      {
        key: "friend-ok:r3",
        targetId: "r3",
        fireAt: new Date("2026-11-30T10:10:00Z"),
        title: "Nuovo amico",
        body: "marco@x.it ha accettato la tua richiesta",
        url: "/settings#amici",
      },
    ]);
  });

  it("dentro la fascia di silenzio l'invio slitta", () => {
    const shift = () => new Date("2026-11-30T10:07:00Z");
    const out = planFriendReminders({ incoming: [{ id: "r1", name: "F", email: "f@x.it", at: "2026-11-29T23:00:00Z" }], accepted: [] }, from, to, shift);
    expect(out.map((r) => r.fireAt.toISOString())).toEqual(["2026-11-30T10:07:00.000Z"]);
  });
});

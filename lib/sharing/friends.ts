/**
 * Amici (D77, incremento 42): come si leggono le righe di `my_connections()`, i messaggi delle risposte
 * di `request_connection` e le notifiche delle richieste. Puro, senza rete.
 */
import { isValidEmail, normalizeEmail } from "../accounts/accounts";

export type ConnectionKind = "incoming" | "outgoing" | "friend" | "blocked" | "declined" | "removed";

/** Una riga di `my_connections()`: l'altra persona vista da chi usa l'app. */
export type Connection = {
  id: string;
  kind: ConnectionKind;
  /** Vuoto per una richiesta a un'email che non ha (ancora) un account. */
  other_id: string | null;
  name: string | null;
  email: string;
  created_at: string;
  responded_at: string | null;
};

export type ConnectionGroups = {
  incoming: Connection[];
  outgoing: Connection[];
  friends: Connection[];
  blocked: Connection[];
};

/** Risposta di `request_connection`. */
export type RequestResult = "sent" | "self" | "invalid" | "limit" | "blocked" | "friends";

/** Risposta di `respond_connection`. */
export type ConnectionAnswer = "accept" | "decline" | "block" | "undo" | "remove" | "withdraw" | "unblock";

const collator = new Intl.Collator("it", { sensitivity: "base" });

/** Il nome da mostrare: quello scelto dalla persona, altrimenti l'email. */
export function displayName(c: Pick<Connection, "name" | "email">): string {
  return c.name?.trim() || c.email;
}

/** L'iniziale per il cerchietto accanto al nome. */
export function initial(c: Pick<Connection, "name" | "email">): string {
  return (displayName(c).trim().charAt(0) || "?").toLocaleUpperCase("it");
}

/**
 * Divide le righe per sezione. Le richieste ricevute vanno dalla più vecchia (chi aspetta da più tempo),
 * gli amici in ordine alfabetico, le richieste inviate dalla più recente. Rifiutate e tolte servono solo
 * all'Annulla e non compaiono.
 */
export function groupConnections(rows: readonly Connection[]): ConnectionGroups {
  const byName = (a: Connection, b: Connection) => collator.compare(displayName(a), displayName(b));
  return {
    incoming: rows.filter((r) => r.kind === "incoming").sort((a, b) => a.created_at.localeCompare(b.created_at)),
    outgoing: rows.filter((r) => r.kind === "outgoing").sort((a, b) => b.created_at.localeCompare(a.created_at)),
    friends: rows.filter((r) => r.kind === "friend").sort(byName),
    blocked: rows.filter((r) => r.kind === "blocked").sort(byName),
  };
}

/** Controllo prima di chiamare il server: null se l'email va bene, altrimenti il messaggio. */
export function emailProblem(raw: string, ownEmail: string | null | undefined): string | null {
  if (!isValidEmail(raw)) return requestMessage("invalid");
  if (ownEmail && normalizeEmail(raw) === normalizeEmail(ownEmail)) return requestMessage("self");
  return null;
}

/**
 * Cosa dire dopo una richiesta. «Inviata» anche quando l'email non ha un account: l'app non rivela chi la usa.
 */
export function requestMessage(result: RequestResult | "network"): string {
  switch (result) {
    case "sent":
      return "Richiesta inviata. Quando la accetta, la persona compare tra i tuoi amici.";
    case "friends":
      return "Siete già amici.";
    case "self":
      return "Questa è la tua email.";
    case "invalid":
      return "Controlla l'email: sembra incompleta.";
    case "limit":
      return "Hai già 20 richieste in attesa. Ritirane qualcuna prima di mandarne altre.";
    case "blocked":
      return "Hai bloccato questa persona. Sbloccala da «Bloccati» per mandarle una richiesta.";
    case "network":
      return "Richiesta non inviata: serve la connessione. Riprova.";
  }
}

/** Il testo del toast dopo una risposta a una richiesta ricevuta o una modifica a un'amicizia. */
export function answerMessage(answer: ConnectionAnswer, c: Pick<Connection, "name" | "email">): string {
  const who = displayName(c);
  switch (answer) {
    case "accept":
      return `Tu e ${who} adesso siete amici.`;
    case "decline":
      return "Richiesta rifiutata. Non te la riproponiamo.";
    case "block":
      return `Hai bloccato ${who}: non può più mandarti richieste.`;
    case "remove":
      return `${who} non è più tra i tuoi amici.`;
    case "withdraw":
      return "Richiesta ritirata.";
    case "unblock":
      return `Hai sbloccato ${who}. Potete di nuovo chiedervi l'amicizia.`;
    case "undo":
      return "Annullato.";
  }
}

/** Le risposte che si annullano dal toast (entro un'ora, lo stesso limite del server). */
export function canUndo(answer: ConnectionAnswer): boolean {
  return answer === "accept" || answer === "decline" || answer === "block" || answer === "remove";
}

// ---------------------------------------------------------------
// Notifiche (dispatch-reminders)
// ---------------------------------------------------------------

/** Una richiesta ricevuta ancora in attesa, o una propria richiesta appena accettata. */
export type FriendEvent = { id: string; name: string | null; email: string; at: string };

export type FriendReminder = { key: string; targetId: string; fireAt: Date; title: string; body: string; url: string };

/**
 * Notifiche degli amici con invio tra `from` (escluso) e `to` (compreso): una per richiesta ricevuta,
 * una per richiesta accettata. `shift` sposta l'invio fuori dalla fascia di silenzio.
 */
export function planFriendReminders(
  input: { incoming: readonly FriendEvent[]; accepted: readonly FriendEvent[] },
  from: Date,
  to: Date,
  shift: (at: Date) => Date,
): FriendReminder[] {
  const out: FriendReminder[] = [];
  const add = (r: Omit<FriendReminder, "fireAt">, at: string) => {
    const fireAt = shift(new Date(at));
    if (fireAt > from && fireAt <= to) out.push({ ...r, fireAt });
  };
  for (const r of input.incoming) {
    add(
      { key: `friend:${r.id}`, targetId: r.id, title: "Richiesta di amicizia", body: `${displayName(r)} vuole aggiungerti agli amici`, url: "/today" },
      r.at,
    );
  }
  for (const r of input.accepted) {
    add(
      { key: `friend-ok:${r.id}`, targetId: r.id, title: "Nuovo amico", body: `${displayName(r)} ha accettato la tua richiesta`, url: "/settings#amici" },
      r.at,
    );
  }
  return out;
}

/**
 * Condivisione con consenso (D77, incremento 43): come si leggono le righe di `my_shares()`, come le scelte
 * di chi riceve si applicano agli eventi condivisi, i testi delle card e dei toast, le notifiche. Puro, senza rete.
 */
import { dueLabel, relativeDay, localTimeString, trimTime, type LocalDate } from "../dates/local";
import { localDateString } from "../dates/today";
import type { Attention } from "../supabase/types";
import { displayName } from "./friends";

export type ShareDirection = "incoming" | "outgoing";
export type ShareStatus = "pending" | "accepted" | "declined" | "left" | "revoked";
export type ShareTarget = "event" | "task" | "list";

/** Una riga di `my_shares()`, vista da chi usa l'app. Per chi condivide una richiesta rifiutata resta `pending`. */
export type Share = {
  id: string;
  direction: ShareDirection;
  other_id: string;
  name: string | null;
  email: string;
  target_type: ShareTarget;
  target_id: string;
  role: "view" | "edit";
  status: ShareStatus;
  title: string;
  start_at: string | null;
  all_day: boolean | null;
  start_date: string | null;
  tz: string | null;
  /** Per le attività: giorno, ora e scadenza. */
  task_date?: string | null;
  task_time?: string | null;
  due_date?: string | null;
  /** Solo per chi riceve: la sua area e la sua attenzione (null: nessuna area, la stessa attenzione dell'evento). */
  recipient_area_id: string | null;
  recipient_attention: Attention | null;
  created_at: string;
  /** Quando ho fatto l'ultima scelta (solo se l'ho fatta io): serve all'Annulla. */
  acted_at: string | null;
  /** Per le liste: della Spesa o dei Film (D78). */
  list_kind?: "shopping" | "movies" | null;
};

/** Dove finisce una lista ricevuta: «nella tua Spesa», «nei tuoi Film». */
export function listPlace(kind: Share["list_kind"]): string {
  return kind === "movies" ? "nei tuoi Film" : "nella tua Spesa";
}

/** Risposta di `share_item`. */
export type ShareResult = "sent" | "already" | "not_friend" | "not_allowed";

/** Risposta di `respond_share`. */
export type ShareAnswer = "accept" | "decline" | "leave" | "revoke" | "undo";

/** La persona dall'altra parte di una condivisione, come compare accanto a una cosa condivisa. */
export type SharePerson = { shareId: string; personId: string; name: string | null; email: string };

function person(s: Share): SharePerson {
  return { shareId: s.id, personId: s.other_id, name: s.name, email: s.email };
}

/** Le richieste ricevute da accettare, dalla più vecchia. */
export function incomingRequests(shares: readonly Share[]): Share[] {
  return shares
    .filter((s) => s.direction === "incoming" && s.status === "pending")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Le persone con cui condivido una cosa, in attesa o che hanno accettato, in ordine di nome. */
export function sharedWith(shares: readonly Share[], type: ShareTarget, id: string): Share[] {
  const collator = new Intl.Collator("it", { sensitivity: "base" });
  return shares
    .filter((s) => s.direction === "outgoing" && s.target_type === type && s.target_id === id && (s.status === "pending" || s.status === "accepted"))
    .sort((a, b) => collator.compare(displayName(a), displayName(b)));
}

/** La condivisione accettata con cui una cosa di un altro arriva a me, se c'è. */
export function receivedShare(shares: readonly Share[], type: ShareTarget, id: string): Share | null {
  return shares.find((s) => s.direction === "incoming" && s.status === "accepted" && s.target_type === type && s.target_id === id) ?? null;
}

/** Riga con i campi che contano per le scelte di chi riceve. */
type Shareable = { id: string; area_id: string | null; attention: Attention; owner_id?: string };

/** Ciò che le viste sanno di una cosa condivisa: da chi arriva, o con chi la condivido. */
export type ShareInfo = {
  /** Vero se la riga è di un'altra persona: la vedo, non la modifico. */
  foreign?: true;
  shared_from?: SharePerson;
  shared_with?: SharePerson[];
};

/**
 * Applica le condivisioni a eventi (o altro) appena letti. Una cosa ricevuta prende l'area e l'attenzione
 * scelte da chi la riceve (l'area del proprietario non è tra le mie) e sa da chi arriva; una mia sa con chi
 * la condivido, se qualcuno ha accettato. Le righe senza condivisione restano identiche.
 */
export function applyShares<T extends Shareable>(rows: readonly T[], shares: readonly Share[], type: ShareTarget, me: string | null): (T & ShareInfo)[] {
  const incoming = new Map<string, Share>();
  const outgoing = new Map<string, Share[]>();
  for (const s of shares) {
    if (s.target_type !== type || s.status !== "accepted") continue;
    if (s.direction === "incoming") incoming.set(s.target_id, s);
    else outgoing.set(s.target_id, [...(outgoing.get(s.target_id) ?? []), s]);
  }
  return rows.map((row) => {
    const mine = !isForeign(row, me);
    const from = mine ? undefined : incoming.get(row.id);
    if (from) {
      return { ...row, foreign: true, area_id: from.recipient_area_id, attention: from.recipient_attention ?? row.attention, shared_from: person(from) };
    }
    if (!mine) return { ...row, foreign: true, area_id: null };
    const to = outgoing.get(row.id);
    return to ? { ...row, shared_with: to.map(person) } : row;
  });
}

/**
 * Un'attività si condivide se è scritta a mano o da un modello, senza ricorrenza, non riservata e non scartata:
 * quelle nate da pasti, lavatrici, urgenti, lezioni e resi seguono la vita di chi le ha (D77). Lo ricontrolla il server.
 */
export function canShareTask(t: { source: string; recurrence_id: string | null; is_private: boolean; status: string; deleted_at: string | null }): boolean {
  return (t.source === "manual" || t.source === "template") && !t.recurrence_id && !t.is_private && t.status !== "dismissed" && !t.deleted_at;
}

/** Vero se la riga è di un'altra persona: la vedo, non la modifico. Senza `owner_id` (creata offline) è mia. */
export function isForeign(row: { owner_id?: string }, me: string | null): boolean {
  return !!row.owner_id && !!me && row.owner_id !== me;
}

/** I campi che dicono quando cade una cosa condivisa: evento (inizio) o attività (giorno, ora, scadenza). */
type When = Pick<Share, "start_at" | "all_day" | "start_date"> & Partial<Pick<Share, "task_date" | "task_time" | "due_date">>;

/**
 * Quando cade la cosa condivisa, per la card: «stasera alle 21», «domani alle 9:30», «sabato, tutto il giorno».
 * Per le attività: «domani alle 18», «oggi», «entro venerdì». Vuoto se non ha una data.
 */
export function shareWhen(s: When, today: LocalDate, tz: string): string {
  if (s.task_date) return s.task_time ? `${relativeDay(s.task_date, today)} alle ${shortTime(trimTime(s.task_time))}` : relativeDay(s.task_date, today);
  if (s.due_date) return dueLabel(s.due_date, today);
  if (s.all_day && s.start_date) return `${relativeDay(s.start_date, today)}, tutto il giorno`;
  if (!s.start_at) return "";
  const start = new Date(s.start_at);
  const day = localDateString(start, tz);
  const time = shortTime(localTimeString(start, tz));
  const evening = Number(localTimeString(start, tz).slice(0, 2)) >= 18;
  const when = day === today && evening ? "stasera" : relativeDay(day, today);
  return `${when} alle ${time}`;
}

/** «Teatro, stasera alle 21»: il titolo e il quando, per la card e per la notifica. */
export function shareSummary(s: When & Pick<Share, "title">, today: LocalDate, tz: string): string {
  const when = shareWhen(s, today, tz);
  return when ? `${s.title}, ${when}` : s.title;
}

/** «09:30» → «9:30», «21:00» → «21». */
function shortTime(hhmm: string): string {
  return hhmm.replace(/^0(\d)/, "$1").replace(/:00$/, "");
}

/** Le parole per una cosa condivisa: «l'evento», «l'attività». */
const NOUN: Record<ShareTarget, string> = { event: "l’evento", task: "l’attività", list: "la lista" };

/** Cosa dire dopo «Condividi». */
export function shareMessage(result: ShareResult | "network", who: Pick<Share, "name" | "email">, type: ShareTarget = "event"): string {
  const name = displayName(who);
  switch (result) {
    case "sent":
      return `Richiesta inviata a ${name}. Vedrà ${NOUN[type]} quando accetta.`;
    case "already":
      return `${name} vede già ${NOUN[type]}.`;
    case "not_friend":
      return `${name} non è tra i tuoi amici.`;
    case "not_allowed":
      return "Questo non si può condividere.";
    case "network":
      return "Non condiviso: serve la connessione. Riprova.";
  }
}

/** Il testo del toast dopo una risposta o una modifica. */
export function shareAnswerMessage(answer: ShareAnswer, s: Pick<Share, "name" | "email" | "title"> & Partial<Pick<Share, "target_type" | "list_kind">>): string {
  const who = displayName(s);
  switch (answer) {
    case "accept":
      return s.target_type === "list" ? `«${s.title}» adesso è ${listPlace(s.list_kind)}.` : `«${s.title}» adesso è anche nella tua agenda.`;
    case "decline":
      return "Rifiutato. Non te lo riproponiamo.";
    case "leave":
      return s.target_type === "list" ? `«${s.title}» non è più ${listPlace(s.list_kind)}.` : `«${s.title}» non è più nella tua agenda.`;
    case "revoke":
      return `Non condividi più «${s.title}» con ${who}.`;
    case "undo":
      return "Annullato.";
  }
}

/**
 * Chi ha completato un'attività condivisa, se non sono io: «Fatta da Ada». Il nome viene dalla condivisione
 * (chi me l'ha mandata, o una delle persone a cui l'ho mandata); se non lo conosco, «Fatta da un'altra persona».
 */
export function doneBy(task: { status: string; completed_by?: string | null } & ShareInfo, me: string | null): string | null {
  if (task.status !== "done" || !task.completed_by || task.completed_by === me) return null;
  const people = [...(task.shared_from ? [task.shared_from] : []), ...(task.shared_with ?? [])];
  const who = people.find((p) => p.personId === task.completed_by);
  return who ? `Fatta da ${displayName(who)}` : "Fatta da un’altra persona";
}

/** Le risposte che si annullano dal toast (entro un'ora, lo stesso limite del server). */
export function canUndoShare(answer: ShareAnswer): boolean {
  return answer !== "undo";
}

// ---------------------------------------------------------------
// Notifiche (dispatch-reminders)
// ---------------------------------------------------------------

/** Una richiesta di condivisione ricevuta, o una mia accettata, vista dal server. */
export type ShareEvent = When & Pick<Share, "title"> & {
  id: string;
  name: string | null;
  email: string;
  at: string;
};

export type ShareReminder = { key: string; targetId: string; fireAt: Date; title: string; body: string; url: string };

/**
 * Notifiche delle condivisioni con invio tra `from` (escluso) e `to` (compreso): una per richiesta ricevuta,
 * con il titolo (scelta di Bibi), una quando qualcuno accetta. Il «quando» si calcola all'invio.
 */
export function planShareReminders(
  input: { incoming: readonly ShareEvent[]; accepted: readonly ShareEvent[] },
  from: Date,
  to: Date,
  tz: string,
  shift: (at: Date) => Date,
): ShareReminder[] {
  const out: ShareReminder[] = [];
  const add = (r: Omit<ShareReminder, "fireAt" | "body">, at: string, body: (today: LocalDate) => string) => {
    const fireAt = shift(new Date(at));
    if (fireAt > from && fireAt <= to) out.push({ ...r, fireAt, body: body(localDateString(fireAt, tz)) });
  };
  for (const s of input.incoming) {
    add(
      { key: `share:${s.id}`, targetId: s.id, title: `${displayName(s)} vuole condividere con te`, url: "/today" },
      s.at,
      (today) => shareSummary(s, today, tz),
    );
  }
  for (const s of input.accepted) {
    add({ key: `share-ok:${s.id}`, targetId: s.id, title: "Condivisione accettata", url: "/today" }, s.at, () => `${displayName(s)} ha accettato: ${s.title}`);
  }
  return out;
}

/**
 * Sottoliste della Spesa (D77, incremento 45): la Spesa principale resta privata; dentro ci sono liste con un nome
 * («Cena di sabato»), proprie o ricevute da un amico. Puro, senza rete.
 */
import type { List } from "../supabase/types";
import { displayName } from "../sharing/friends";
import type { Share, SharePerson } from "../sharing/shares";

export type ListTab = {
  id: string;
  name: string;
  /** La Spesa principale, una mia sottolista, una ricevuta da un amico. */
  kind: "main" | "own" | "received";
  /** Posso aggiungere, spuntare, modificare? Sì nelle mie; nelle ricevute solo con «Può modificare». */
  canEdit: boolean;
  /** Per le ricevute: chi me l'ha condivisa. */
  from: SharePerson | null;
  /** La condivisione ricevuta, per uscire. */
  shareId: string | null;
};

export const MAX_LIST_NAME = 60;

/** Le liste con sottoliste condivisibili: la Spesa (D77) e i Film (D78). */
export type SublistKind = "shopping" | "movies";

/** Il nome della lista principale: non si può dare a una sottolista. */
export const MAIN_NAME: Record<SublistKind, string> = { shopping: "Spesa", movies: "Film" };

const collator = new Intl.Collator("it", { sensitivity: "base" });

/** Vero se la lista è la Spesa principale di chi usa l'app (non una sottolista, non di altri). */
export function isMainShopping(l: Pick<List, "kind" | "parent_id" | "owner_id">, me: string | null, kind: SublistKind = "shopping"): boolean {
  return l.kind === kind && !l.parent_id && (!l.owner_id || !me || l.owner_id === me);
}

/**
 * Le schede della Spesa: prima la principale, poi le mie sottoliste nell'ordine in cui sono nate, poi quelle
 * ricevute in ordine di nome. Una lista ricevuta compare solo se la condivisione è accettata.
 */
export function listTabs(lists: readonly List[], shares: readonly Share[], me: string | null, kind: SublistKind = "shopping"): ListTab[] {
  const main = lists.find((l) => isMainShopping(l, me, kind));
  const own = lists.filter((l) => l.kind === kind && l.parent_id && (!l.owner_id || l.owner_id === me));
  const received = new Map(shares.filter((s) => s.direction === "incoming" && s.status === "accepted" && s.target_type === "list").map((s) => [s.target_id, s]));
  const tabs: ListTab[] = [];
  if (main) tabs.push({ id: main.id, name: MAIN_NAME[kind], kind: "main", canEdit: true, from: null, shareId: null });
  for (const l of own) tabs.push({ id: l.id, name: l.name, kind: "own", canEdit: true, from: null, shareId: null });
  const theirs = lists
    .filter((l) => l.kind === kind && l.parent_id && l.owner_id && me && l.owner_id !== me && received.has(l.id))
    .map((l) => {
      const s = received.get(l.id)!;
      return {
        id: l.id,
        name: l.name,
        kind: "received" as const,
        canEdit: s.role === "edit",
        from: { shareId: s.id, personId: s.other_id, name: s.name, email: s.email },
        shareId: s.id,
      };
    })
    .sort((a, b) => collator.compare(a.name, b.name));
  return [...tabs, ...theirs];
}

/** Il nome di una nuova lista: null se va bene, altrimenti cosa dire. */
export function listNameProblem(raw: string, existing: readonly string[], kind: SublistKind = "shopping"): string | null {
  const name = raw.trim();
  if (!name) return `Scrivi un nome, per esempio «${kind === "movies" ? "Serata con Cleo" : "Cena di sabato"}».`;
  if (name.length > MAX_LIST_NAME) return `Al massimo ${MAX_LIST_NAME} caratteri.`;
  if (name.toLocaleLowerCase("it") === MAIN_NAME[kind].toLocaleLowerCase("it")) return `«${MAIN_NAME[kind]}» è già la lista principale: scegli un altro nome.`;
  if (existing.some((e) => collator.compare(e, name) === 0)) return "Hai già una lista con questo nome.";
  return null;
}

/** La riga sotto il nome di una lista ricevuta: «Da Ada · Puoi modificarla» / «Da Ada · Solo da vedere». */
export function receivedLabel(tab: Pick<ListTab, "from" | "canEdit">): string {
  const who = tab.from ? `Da ${displayName(tab.from)}` : "Da un amico";
  return `${who} · ${tab.canEdit ? "Puoi modificarla" : "Solo da vedere"}`;
}

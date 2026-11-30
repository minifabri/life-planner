/**
 * Aggiornamento della PWA installata. L'app installata si apre con la versione salvata sul telefono e scarica
 * la nuova in sottofondo: finché non è pronta, mostra la versione vecchia (anche per qualche minuto, su un
 * telefono lento). Per non lasciare nessuno a guardare una versione vecchia senza saperlo, l'app lo dice:
 * «C'è una versione nuova», con un pulsante per aggiornare. Puro, senza browser.
 */

/** idle: niente di nuovo; downloading: la versione nuova si sta scaricando; ready: è pronta, serve ricaricare. */
export type UpdateState = "idle" | "downloading" | "ready";

export type UpdateEvent =
  /** Il browser ha trovato una versione nuova del service worker. */
  | { type: "found" }
  /** La versione nuova non si è installata (rete, spazio): si resta con quella di prima, senza messaggio. */
  | { type: "failed" }
  /** La versione nuova ha preso il controllo: si ricarica, o si chiede di farlo. */
  | { type: "activated" };

/**
 * Lo stato dopo un evento. `hadController` dice se la pagina era già gestita da un service worker: alla prima
 * installazione non c'è nessuna versione vecchia da sostituire, quindi nessun messaggio.
 */
export function nextUpdateState(state: UpdateState, event: UpdateEvent, hadController: boolean): UpdateState {
  if (!hadController) return "idle";
  switch (event.type) {
    case "found":
      return state === "ready" ? "ready" : "downloading";
    case "failed":
      return state === "downloading" ? "idle" : state;
    case "activated":
      return "ready";
  }
}

/**
 * Quando la versione nuova è pronta: si ricarica da sola se l'app non è in vista, se chi la usa ha chiesto di
 * aggiornare, o se non sta scrivendo; altrimenti aspetta (ricaricare farebbe perdere il testo) e il messaggio resta.
 */
export function shouldReload(state: UpdateState, ctx: { hidden: boolean; editing: boolean; requested: boolean }): boolean {
  return state === "ready" && (ctx.hidden || ctx.requested || !ctx.editing);
}

export type UpdateMessage = { text: string; action: string | null };

/** Cosa dice il messaggio, e se c'è il pulsante. Null: nessun messaggio. */
export function updateMessage(state: UpdateState, requested: boolean): UpdateMessage | null {
  if (state === "idle") return null;
  if (requested) return { text: "Aggiorno appena la versione nuova è pronta…", action: null };
  if (state === "downloading") return { text: "C’è una versione nuova dell’app: la sto scaricando.", action: "Aggiorna" };
  return { text: "C’è una versione nuova: tocca per aggiornare.", action: "Aggiorna" };
}

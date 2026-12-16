// Suggerimenti proattivi (incremento 58): niente chiamate in background né notifiche. La prima volta che si apre il dot
// in un giorno, con i suggerimenti accesi e almeno una sezione leggibile, il dot fa da sé il riepilogo del giorno.
// Una sola chiamata al giorno per dispositivo, con la chiave di chi usa l'app.

export const BRIEF_STORAGE_KEY = "lp-dot-brief";

/** Il messaggio nascosto che avvia il riepilogo: nella conversazione non si vede, il dot risponde con il riepilogo. */
export const BRIEF_PROMPT = [
  "Fai il riepilogo del giorno, senza saluti lunghi.",
  "Guarda con gli strumenti l'agenda di oggi e dei prossimi 3 giorni (e la Spesa solo se ti serve).",
  "Segnala in al massimo 4 punti brevi: attività rimaste indietro, scadenze vicine, eventi di oggi e domani, giornate molto piene.",
  "Se c'è qualcosa di utile e ovvio da aggiungere (per esempio un promemoria per una scadenza vicina), proponilo con lo strumento adatto: al massimo una proposta, mai cose inventate.",
  "Se non c'è nulla di rilevante, dillo in una riga.",
].join(" ");

/** Vero se oggi il riepilogo non è ancora stato fatto e le condizioni ci sono. */
export function shouldBrief(input: { proactive: boolean; readable: number; lastBrief: string | null; today: string }): boolean {
  return input.proactive && input.readable > 0 && input.lastBrief !== input.today;
}

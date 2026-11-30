"use client";

import { useEffect, useRef, useState } from "react";
import { listenForInstallPrompt } from "@/lib/pwa/install";
import { nextUpdateState, shouldReload, updateMessage, type UpdateEvent, type UpdateState } from "@/lib/pwa/update";

/** Si sta scrivendo qualcosa: ricaricare adesso farebbe perdere il testo. */
function editing(): boolean {
  const el = document.activeElement;
  return !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable);
}

export function ServiceWorkerRegister() {
  const [state, setState] = useState<UpdateState>("idle");
  const [requested, setRequested] = useState(false);
  // Lo stato serve anche dentro i listener registrati una volta sola.
  const stateRef = useRef<UpdateState>("idle");
  const requestedRef = useRef(false);
  const reloading = useRef(false);

  function reload() {
    if (reloading.current) return;
    reloading.current = true;
    window.location.reload();
  }

  function maybeReload() {
    if (shouldReload(stateRef.current, { hidden: document.hidden, editing: editing(), requested: requestedRef.current })) reload();
  }

  useEffect(() => {
    // Su Android Chrome offre l'installazione appena la pagina è pronta: l'evento va preso subito.
    listenForInstallPrompt();
    if (!("serviceWorker" in navigator)) return;
    const sw = navigator.serviceWorker;
    // Alla prima installazione non c'è nessuna versione vecchia da sostituire: conta se la pagina era già
    // gestita da un service worker prima dell'evento.
    let controlled = !!sw.controller;
    let registration: ServiceWorkerRegistration | null = null;

    function apply(event: UpdateEvent) {
      const next = nextUpdateState(stateRef.current, event, controlled);
      stateRef.current = next;
      setState(next);
    }

    // La versione nuova si scarica in sottofondo: finché non è pronta l'app mostra la vecchia, e lo dice.
    function watch(worker: ServiceWorker | null) {
      if (!worker) return;
      controlled = !!sw.controller;
      apply({ type: "found" });
      worker.addEventListener("statechange", () => {
        if (worker.state === "redundant") apply({ type: "failed" });
      });
    }

    sw
      // Stesso scope del service worker precedente (/sw.js): la registrazione, e con lei l'iscrizione push, resta la stessa.
      .register("/serwist/sw.js", { scope: "/", updateViaCache: "none" })
      .then((r) => {
        registration = r;
        watch(r.installing);
        r.addEventListener("updatefound", () => watch(r.installing));
      })
      .catch((err) => console.error("Registrazione del service worker non riuscita", err));

    // La PWA installata resta aperta per giorni e non ricarica mai la pagina: quando torna in primo piano
    // si controlla se c'è una versione nuova, e quando il nuovo service worker prende il controllo si ricarica
    // (subito, se non si sta scrivendo; altrimenti resta il messaggio con «Aggiorna»).
    function onControllerChange() {
      apply({ type: "activated" });
      controlled = true;
      maybeReload();
    }
    function onVisibility() {
      if (document.hidden) maybeReload();
      else registration?.update().catch(() => {});
    }
    sw.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      sw.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // Le funzioni usano solo ref: i listener si registrano una volta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const message = updateMessage(state, requested);
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(8px+env(safe-area-inset-top))] z-50 flex justify-center px-4"
    >
      <div className="pointer-events-auto flex min-h-11 max-w-md items-center gap-2 rounded-xl border border-line-2 bg-surface-2 pl-4 pr-1.5 text-sm shadow-lg">
        <span className="py-2">{message.text}</span>
        {message.action ? (
          <button
            type="button"
            className="min-h-11 shrink-0 rounded-lg px-3 font-medium text-accent"
            onClick={() => {
              requestedRef.current = true;
              setRequested(true);
              maybeReload();
            }}
          >
            {message.action}
          </button>
        ) : (
          <span className="w-2.5" />
        )}
      </div>
    </div>
  );
}

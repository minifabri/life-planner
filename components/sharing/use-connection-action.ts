"use client";

import { useState } from "react";
import { useToast } from "@/components/ui/toast";
import { respondConnection } from "@/lib/data/friends";
import { answerMessage, canUndo, type Connection, type ConnectionAnswer } from "@/lib/sharing/friends";

/**
 * Risposte e modifiche alle amicizie (D77), con il toast e l'Annulla dove serve (D70).
 * `busy` è l'id della riga in lavorazione, per disattivarne i pulsanti.
 */
export function useConnectionAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function act(c: Connection, answer: ConnectionAnswer) {
    setBusy(c.id);
    try {
      await respondConnection(c.id, answer);
    } catch {
      toast({ message: "Non è andata: serve la connessione. Riprova.", tone: "warn" });
      return;
    } finally {
      setBusy(null);
    }
    toast({
      message: answerMessage(answer, c),
      ...(canUndo(answer)
        ? {
            actionLabel: "Annulla",
            onAction: () =>
              void respondConnection(c.id, "undo").catch(() => toast({ message: "Annulla non riuscito: serve la connessione.", tone: "warn" })),
          }
        : {}),
    });
  }

  return { act, busy };
}

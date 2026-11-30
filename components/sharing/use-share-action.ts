"use client";

import { useState } from "react";
import { useToast } from "@/components/ui/toast";
import { respondShare } from "@/lib/data/shares";
import { canUndoShare, shareAnswerMessage, type Share, type ShareAnswer } from "@/lib/sharing/shares";

/**
 * Risposte e modifiche alle condivisioni (D77), con il toast e l'Annulla (D70).
 * `busy` è l'id della condivisione in lavorazione, per disattivarne i pulsanti.
 */
export function useShareAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function act(s: Share, answer: ShareAnswer): Promise<boolean> {
    setBusy(s.id);
    try {
      await respondShare(s.id, answer);
    } catch {
      toast({ message: "Non è andata: serve la connessione. Riprova.", tone: "warn" });
      return false;
    } finally {
      setBusy(null);
    }
    toast({
      message: shareAnswerMessage(answer, s),
      ...(canUndoShare(answer)
        ? {
            actionLabel: "Annulla",
            onAction: () =>
              void respondShare(s.id, "undo").catch(() => toast({ message: "Annulla non riuscito: serve la connessione.", tone: "warn" })),
          }
        : {}),
    });
    return true;
  }

  return { act, busy };
}

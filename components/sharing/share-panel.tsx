"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Segmented } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { FriendAvatar } from "@/components/sharing/friend-avatar";
import { useShareAction } from "@/components/sharing/use-share-action";
import { useConnections } from "@/lib/data/friends";
import { setShareRole, shareItem, useShares } from "@/lib/data/shares";
import { displayName, groupConnections, type Connection } from "@/lib/sharing/friends";
import { shareMessage, sharedWith, type ShareTarget } from "@/lib/sharing/shares";

/**
 * «Condividi» nel dettaglio di una cosa propria (D77): con chi è già condivisa (in attesa o accettata, con
 * «Smetti»), e gli amici a cui mandarla con un tocco. Chi riceve deve accettare. Serve la connessione.
 */
export function SharePanel({ type, id, listKind }: { type: ShareTarget; id: string; listKind?: "shopping" | "movies" }) {
  const toast = useToast();
  const shares = useShares();
  const friends = groupConnections(useConnections().data ?? []).friends;
  const { act, busy } = useShareAction();
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  // Per le liste (D77): chi riceve può modificarla, o solo vederla.
  const [role, setRole] = useState<"edit" | "view">("edit");
  const isList = type === "list";

  const current = sharedWith(shares.data ?? [], type, id);
  const taken = new Set(current.map((s) => s.other_id));
  const available = friends.filter((f) => f.other_id && !taken.has(f.other_id));

  async function send(friend: Connection) {
    if (!friend.other_id) return;
    setSending(friend.other_id);
    try {
      const result = await shareItem(type, id, friend.other_id, isList ? role : "view");
      toast({ message: shareMessage(result, friend, type), tone: result === "sent" || result === "already" ? undefined : "warn" });
    } catch {
      toast({ message: shareMessage("network", friend, type), tone: "warn" });
    } finally {
      setSending(null);
    }
  }

  async function changeRole(shareId: string, next: "edit" | "view") {
    try {
      await setShareRole(shareId, next);
    } catch {
      toast({ message: "Non cambiato: serve la connessione. Riprova.", tone: "warn" });
    }
  }

  const status = (accepted: boolean) =>
    !accepted ? "In attesa di risposta" : type === "list" ? (listKind === "movies" ? "Ce l’ha nei suoi Film" : "Ce l’ha nella sua Spesa") : "Ce l’ha nella sua agenda";

  return (
    <section aria-label="Condivisione" className="flex flex-col gap-2 border-t border-line pt-3">
      <h3 className="text-xs text-text-2">Condiviso con</h3>
      {current.length === 0 ? <p className="text-sm text-text-3">Nessuno, per ora.</p> : null}
      {current.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line">
          {current.map((s) => (
            <li key={s.id} className="flex min-h-11 items-center gap-2.5 py-1.5">
              <FriendAvatar person={s} size={24} />
              <span className="min-w-0 flex-1 text-sm">
                <span className="break-words">{displayName(s)}</span>
                <span className="block text-xs text-text-3">{status(s.status === "accepted")}</span>
              </span>
              {isList ? (
                <Button variant="quiet" onClick={() => void changeRole(s.id, s.role === "edit" ? "view" : "edit")}>
                  {s.role === "edit" ? "Può modificare" : "Solo vedere"}
                </Button>
              ) : null}
              <Button variant="quiet" disabled={busy === s.id} onClick={() => void act(s, "revoke")}>
                Smetti
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {!open ? (
        <div>
          <Button onClick={() => setOpen(true)}>Condividi</Button>
        </div>
      ) : friends.length === 0 ? (
        <p className="text-sm text-text-2">
          Per condividere servono degli amici.{" "}
          <Link href="/settings#amici" className="underline underline-offset-2">
            Aggiungili in Impostazioni › Amici
          </Link>
          .
        </p>
      ) : available.length === 0 ? (
        <p className="text-sm text-text-2">Già condiviso con tutti i tuoi amici.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {isList ? (
            <Segmented
              label="Cosa può fare"
              value={role}
              onChange={setRole}
              options={[
                { value: "edit", label: "Può modificare" },
                { value: "view", label: "Solo vedere" },
              ]}
            />
          ) : null}
          <p className="text-xs text-text-2">
            {type === "task"
              ? "Con chi? Dopo aver accettato potrà completarla per tutti, non modificarla."
              : type === "list"
                ? role === "edit"
                  ? `Con chi? Dopo aver accettato potrà aggiungere, ${listKind === "movies" ? "segnare come visti e togliere film" : "spuntare e togliere articoli"}.`
                  : "Con chi? Dopo aver accettato vedrà la lista, senza modificarla."
                : "Con chi? Vedrà l’evento dopo aver accettato, senza poterlo modificare."}
          </p>
          <ul className="flex flex-wrap gap-2">
            {available.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  disabled={sending === f.other_id}
                  onClick={() => void send(f)}
                  className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-3 text-sm hover:bg-surface-2 disabled:opacity-50"
                >
                  <FriendAvatar person={f} size={22} />
                  {displayName(f)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

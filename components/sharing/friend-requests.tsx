"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/form";
import { Icon } from "@/components/ui/icon";
import { FriendAvatar } from "@/components/sharing/friend-avatar";
import { useConnectionAction } from "@/components/sharing/use-connection-action";
import { useConnections } from "@/lib/data/friends";
import { displayName, groupConnections, type Connection } from "@/lib/sharing/friends";

/** Oltre questo numero le richieste diventano una card sola che porta a Impostazioni › Amici. */
const MAX_CARDS = 3;

/**
 * Richieste di amicizia ricevute, in Oggi (D77, con D70): Accetta o Rifiuta con un tocco, Blocca in «Altro».
 * Senza richieste non mostra nulla.
 */
export function FriendRequests() {
  const incoming = groupConnections(useConnections().data ?? []).incoming;
  if (incoming.length === 0) return null;

  return (
    <section aria-label="Richieste di amicizia" className="flex flex-col gap-2">
      <h2 className="label-mono">Richieste di amicizia</h2>
      {incoming.length > MAX_CARDS ? (
        <Link
          href="/settings#amici"
          className="flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3 text-sm hover:bg-surface-2"
        >
          <span>{incoming.length} persone vogliono aggiungerti agli amici</span>
          <Icon name="chevronRight" size={14} />
        </Link>
      ) : (
        <ul className="flex flex-col gap-2">
          {incoming.map((c) => (
            <RequestCard key={c.id} request={c} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function RequestCard({ request: c }: { request: Connection }) {
  const { act, busy } = useConnectionAction();
  const [more, setMore] = useState(false);
  const disabled = busy === c.id;
  const name = displayName(c);

  return (
    <li className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3">
      <div className="flex items-center gap-2.5">
        <FriendAvatar person={c} />
        <p className="min-w-0 text-sm">
          <span className="font-medium">{name}</span> vuole aggiungerti agli amici.
          {c.name ? <span className="block break-all text-xs text-text-3">{c.email}</span> : null}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void act(c, "accept")} disabled={disabled}>
          Accetta
        </Button>
        <Button onClick={() => void act(c, "decline")} disabled={disabled}>
          Rifiuta
        </Button>
        {more ? (
          <Button variant="quiet" onClick={() => void act(c, "block")} disabled={disabled}>
            Blocca
          </Button>
        ) : (
          <Button variant="quiet" onClick={() => setMore(true)} disabled={disabled}>
            Altro
          </Button>
        )}
      </div>
    </li>
  );
}

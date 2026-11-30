"use client";

import { Button } from "@/components/ui/form";
import { FriendAvatar } from "@/components/sharing/friend-avatar";
import { useShareAction } from "@/components/sharing/use-share-action";
import { useShares } from "@/lib/data/shares";
import type { LocalDate } from "@/lib/dates/local";
import { displayName } from "@/lib/sharing/friends";
import { incomingRequests, shareSummary, type Share } from "@/lib/sharing/shares";

/**
 * Richieste di condivisione ricevute, in Oggi (D77, con D70): «Ada vuole condividere con te: Teatro, stasera alle 21»,
 * Accetta o Rifiuta con un tocco. Rifiutata non torna. Senza richieste non mostra nulla.
 */
export function ShareRequests({ today, tz }: { today: LocalDate; tz: string }) {
  const requests = incomingRequests(useShares().data ?? []);
  if (requests.length === 0) return null;

  return (
    <section aria-label="Condivisioni ricevute" className="flex flex-col gap-2">
      <h2 className="label-mono">Condivisioni</h2>
      <ul className="flex flex-col gap-2">
        {requests.map((s) => (
          <ShareRequestCard key={s.id} share={s} today={today} tz={tz} />
        ))}
      </ul>
    </section>
  );
}

function ShareRequestCard({ share: s, today, tz }: { share: Share; today: LocalDate; tz: string }) {
  const { act, busy } = useShareAction();
  const disabled = busy === s.id;

  return (
    <li className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3">
      <div className="flex items-center gap-2.5">
        <FriendAvatar person={s} />
        <p className="min-w-0 text-sm">
          <span className="font-medium">{displayName(s)}</span> vuole condividere con te:{" "}
          <span className="font-medium">{shareSummary(s, today, tz)}</span>
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void act(s, "accept")} disabled={disabled}>
          Accetta
        </Button>
        <Button onClick={() => void act(s, "decline")} disabled={disabled}>
          Rifiuta
        </Button>
      </div>
    </li>
  );
}

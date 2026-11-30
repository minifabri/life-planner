"use client";

import { Sheet } from "@/components/ui/sheet";
import { KindIcon } from "@/components/today/quiet-events";
import { SharePrefs, SharedFrom } from "@/components/sharing/share-prefs";
import { useShares } from "@/lib/data/shares";
import type { Occurrence } from "@/lib/events/day";
import { displayTitle } from "@/lib/events/kind";
import { receivedShare } from "@/lib/sharing/shares";

/**
 * Un evento che un amico mi ha condiviso (D77): lo vedo, non lo modifico. Scelgo solo la mia area e la mia
 * attenzione, e posso uscire dalla condivisione, con Annulla.
 */
export function SharedEventSheet({ occurrence, onClose }: { occurrence: Occurrence; onClose: () => void }) {
  const { event, allDay, startTime, endTime } = occurrence;
  const share = receivedShare(useShares().data ?? [], "event", event.id);
  const from = event.shared_from ?? (share ? { name: share.name, email: share.email } : null);
  const when = allDay ? "Tutto il giorno" : endTime ? `${startTime}–${endTime}` : startTime;

  return (
    <Sheet title="Evento condiviso" isOpen onClose={onClose}>
      <p className="flex items-center gap-2 text-[17px] leading-snug">
        <KindIcon kind={event.kind} title={event.title} size={16} />
        {displayTitle(event)}
      </p>
      <p className="text-sm text-text-2">{[when, event.location].filter(Boolean).join(" · ")}</p>
      {event.notes ? <p className="whitespace-pre-wrap text-sm text-text-2">{event.notes}</p> : null}
      <SharedFrom from={from} note="Lo modifica solo chi l’ha creato." />
      <SharePrefs type="event" id={event.id} attention={event.attention} onLeft={onClose} />
    </Sheet>
  );
}

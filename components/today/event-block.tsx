"use client";

import { areaTintStyle } from "@/components/today/task-row";
import { Icon } from "@/components/ui/icon";
import { KindIcon } from "@/components/today/quiet-events";
import { SharedMark } from "@/components/sharing/shared-mark";
import { AttentionMark } from "@/components/ui/marks";
import type { Occurrence } from "@/lib/events/day";
import { displayTitle, KIND_LABEL } from "@/lib/events/kind";
import type { Area } from "@/lib/supabase/types";

/** Un evento nell'agenda: un blocco, senza casella di spunta, con la sfumatura e la striscia della sua area. `past` lo attenua quando è già finito. */
export function EventBlock({ occurrence, area, past = false, onOpen }: { occurrence: Occurrence; area?: Area; past?: boolean; onOpen: () => void }) {
  const { event, allDay, startTime, endTime } = occurrence;
  const when = allDay ? "Tutto il giorno" : endTime ? `${startTime}–${endTime}` : startTime;
  return (
    <li className={past ? "opacity-50" : undefined}>
      <button
        type="button"
        onClick={onOpen}
        style={areaTintStyle(area)}
        className={`flex min-h-11 w-full flex-col justify-center gap-0.5 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-left hover:bg-surface-2 ${area ? "area-tint rounded-l-none" : ""}`}
      >
        <span className="flex items-center gap-2 text-[15px] font-medium leading-snug">
          <span className="text-text-3">
            <KindIcon kind={event.kind} title={event.title} size={14} />
          </span>
          {event.kind !== "event" ? <span className="sr-only">{KIND_LABEL[event.kind]}: </span> : null}
          <span className="min-w-0 flex-1 break-words">{displayTitle(event)}</span>
          {event.is_private ? (
            <span className="shrink-0 text-text-3">
              <Icon name="lock" size={13} />
              <span className="sr-only">Riservato</span>
            </span>
          ) : null}
          <SharedMark item={event} />
          <AttentionMark level={event.attention} />
        </span>
        <span className="text-xs text-text-3">{[when, area?.name, event.location].filter(Boolean).join(" · ")}</span>
      </button>
    </li>
  );
}

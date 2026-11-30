"use client";

import { useAuth } from "@/components/auth/auth-provider";
import { Button } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import { SharePrefs, SharedFrom } from "@/components/sharing/share-prefs";
import { useTaskActions } from "@/lib/data/hooks";
import { useShares } from "@/lib/data/shares";
import { dueLabel, relativeDay, trimTime, type LocalDate } from "@/lib/dates/local";
import { doneBy, receivedShare } from "@/lib/sharing/shares";
import type { Task } from "@/lib/supabase/types";

/**
 * Un'attività che un amico mi ha condiviso (D77): da fare insieme. La completo o la rimetto da fare, e vale
 * per tutti («Fatta da …»); il resto lo cambia chi l'ha creata. Scelgo la mia area e la mia attenzione.
 */
export function SharedTaskSheet({ task, today, tz, onClose }: { task: Task; today: LocalDate; tz: string; onClose: () => void }) {
  const me = useAuth().session?.user.id ?? null;
  const actions = useTaskActions(today, tz);
  const share = receivedShare(useShares().data ?? [], "task", task.id);
  const from = task.shared_from ?? (share ? { name: share.name, email: share.email } : null);
  const done = task.status === "done";
  const when = task.date
    ? `${relativeDay(task.date, today)}${task.time ? ` alle ${trimTime(task.time)}` : ""}`
    : task.due_date
      ? dueLabel(task.due_date, today)
      : null;
  const by = doneBy(task, me);

  return (
    <Sheet title="Attività condivisa" isOpen onClose={onClose}>
      <p className={`text-[17px] leading-snug ${done ? "text-text-3 line-through" : ""}`}>{task.title}</p>
      {when ? <p className="text-sm text-text-2">{when.charAt(0).toUpperCase() + when.slice(1)}</p> : null}
      {task.notes ? <p className="whitespace-pre-wrap text-sm text-text-2">{task.notes}</p> : null}
      <SharedFrom from={from} note="La modifica solo chi l’ha creata; completarla vale per tutti." />
      {done ? <p className="text-sm text-text-2">{by ?? "Fatta."}</p> : null}
      <div>
        <Button
          variant={done ? "secondary" : "primary"}
          onClick={() => {
            void actions.toggle(task);
            onClose();
          }}
        >
          {done ? "Rimetti da fare" : "Completa"}
        </Button>
      </div>
      <SharePrefs type="task" id={task.id} attention={task.attention} onLeft={onClose} />
    </Sheet>
  );
}

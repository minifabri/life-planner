"use client";

import { useState } from "react";
import { Button, Field, Segmented, inputClass } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { KindIcon } from "@/components/today/quiet-events";
import { FriendAvatar } from "@/components/sharing/friend-avatar";
import { useShareAction } from "@/components/sharing/use-share-action";
import { useAreas } from "@/lib/data/hooks";
import { setSharePrefs, useShares } from "@/lib/data/shares";
import type { Occurrence } from "@/lib/events/day";
import { displayTitle } from "@/lib/events/kind";
import { displayName } from "@/lib/sharing/friends";
import { receivedShare } from "@/lib/sharing/shares";
import type { Attention } from "@/lib/supabase/types";

/**
 * Un evento che un amico mi ha condiviso (D77): lo vedo, non lo modifico. Scelgo solo la mia area e la mia
 * attenzione (che decide anche le mie notifiche), e posso uscire dalla condivisione, con Annulla.
 */
export function SharedEventSheet({ occurrence, onClose }: { occurrence: Occurrence; onClose: () => void }) {
  const { event, allDay, startTime, endTime } = occurrence;
  const toast = useToast();
  const areas = useAreas().data ?? [];
  const share = receivedShare(useShares().data ?? [], "event", event.id);
  const { act, busy } = useShareAction();
  const [areaId, setAreaId] = useState(share?.recipient_area_id ?? "");
  const [attention, setAttention] = useState<Attention>(share?.recipient_attention ?? event.attention);
  const [saving, setSaving] = useState(false);

  const from = event.shared_from ?? (share ? { name: share.name, email: share.email } : null);
  const when = allDay ? "Tutto il giorno" : endTime ? `${startTime}–${endTime}` : startTime;

  async function save(nextArea: string, nextAttention: Attention) {
    if (!share) return;
    setSaving(true);
    try {
      await setSharePrefs(share.id, nextArea || null, nextAttention);
    } catch {
      toast({ message: "Non salvato: serve la connessione. Riprova.", tone: "warn" });
      setAreaId(share.recipient_area_id ?? "");
      setAttention(share.recipient_attention ?? event.attention);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet title="Evento condiviso" isOpen onClose={onClose}>
      <p className="flex items-center gap-2 text-[17px] leading-snug">
        <KindIcon kind={event.kind} title={event.title} size={16} />
        {displayTitle(event)}
      </p>
      <p className="text-sm text-text-2">{[when, event.location].filter(Boolean).join(" · ")}</p>
      {event.notes ? <p className="whitespace-pre-wrap text-sm text-text-2">{event.notes}</p> : null}

      {from ? (
        <p className="flex items-center gap-2 text-sm text-text-2">
          <FriendAvatar person={from} size={22} />
          <span>
            Condiviso da <span className="font-medium text-text">{displayName(from)}</span>. Lo modifica solo chi l’ha creato.
          </span>
        </p>
      ) : (
        <p className="text-sm text-text-2">Condiviso da un amico. Lo modifica solo chi l’ha creato.</p>
      )}

      {share ? (
        <div className="flex flex-col gap-4 border-t border-line pt-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-text-2">La tua attenzione</span>
            <Segmented
              label="La tua attenzione"
              value={attention}
              onChange={(v) => {
                setAttention(v);
                void save(areaId, v);
              }}
              options={[
                { value: "low", label: "Bassa" },
                { value: "medium", label: "Media" },
                { value: "high", label: "Alta" },
              ]}
            />
          </div>
          {areas.length ? (
            <Field label="La tua area" htmlFor="shared-area">
              <select
                id="shared-area"
                value={areaId}
                disabled={saving}
                onChange={(e) => {
                  setAreaId(e.target.value);
                  void save(e.target.value, attention);
                }}
                className={inputClass}
              >
                <option value="">Nessuna</option>
                {areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <div>
            <Button
              variant="quiet"
              disabled={busy === share.id}
              onClick={() =>
                void act(share, "leave").then((ok) => {
                  if (ok) onClose();
                })
              }
            >
              Esci dalla condivisione
            </Button>
          </div>
        </div>
      ) : null}
    </Sheet>
  );
}

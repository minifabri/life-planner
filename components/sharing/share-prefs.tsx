"use client";

import { useState } from "react";
import { Button, Field, Segmented, inputClass } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { FriendAvatar } from "@/components/sharing/friend-avatar";
import { useShareAction } from "@/components/sharing/use-share-action";
import { useAreas } from "@/lib/data/hooks";
import { setSharePrefs, useShares } from "@/lib/data/shares";
import { displayName } from "@/lib/sharing/friends";
import { receivedShare, type SharePerson, type ShareTarget } from "@/lib/sharing/shares";
import type { Attention } from "@/lib/supabase/types";

/** «Condiviso da Ada. Lo modifica solo chi l'ha creato.» */
export function SharedFrom({ from, note }: { from: Pick<SharePerson, "name" | "email"> | null; note: string }) {
  return from ? (
    <p className="flex items-center gap-2 text-sm text-text-2">
      <FriendAvatar person={from} size={22} />
      <span>
        Da <span className="font-medium text-text">{displayName(from)}</span>. {note}
      </span>
    </p>
  ) : (
    <p className="text-sm text-text-2">Da un amico. {note}</p>
  );
}

/**
 * Le scelte di chi riceve una cosa condivisa (D77): la sua attenzione (che decide anche le sue notifiche),
 * la sua area, e «Esci dalla condivisione» con Annulla.
 */
export function SharePrefs({ type, id, attention: fallback, onLeft }: { type: ShareTarget; id: string; attention: Attention; onLeft: () => void }) {
  const toast = useToast();
  const areas = useAreas().data ?? [];
  const share = receivedShare(useShares().data ?? [], type, id);
  const { act, busy } = useShareAction();
  const [areaId, setAreaId] = useState(share?.recipient_area_id ?? "");
  const [attention, setAttention] = useState<Attention>(share?.recipient_attention ?? fallback);
  const [saving, setSaving] = useState(false);

  if (!share) return null;

  async function save(nextArea: string, nextAttention: Attention) {
    if (!share) return;
    setSaving(true);
    try {
      await setSharePrefs(share.id, nextArea || null, nextAttention);
    } catch {
      toast({ message: "Non salvato: serve la connessione. Riprova.", tone: "warn" });
      setAreaId(share.recipient_area_id ?? "");
      setAttention(share.recipient_attention ?? fallback);
    } finally {
      setSaving(false);
    }
  }

  return (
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
              if (ok) onLeft();
            })
          }
        >
          Esci dalla condivisione
        </Button>
      </div>
    </div>
  );
}

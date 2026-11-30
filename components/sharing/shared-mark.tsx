import { FriendAvatar } from "@/components/sharing/friend-avatar";
import { displayName } from "@/lib/sharing/friends";
import type { ShareInfo } from "@/lib/sharing/shares";

/**
 * Accanto a una cosa condivisa (D77): l'iniziale di chi me l'ha condivisa, oppure quelle delle persone con cui
 * la condivido (al massimo due, poi «+N»). Per le tecnologie assistive, una frase.
 */
export function SharedMark({ item, size = 18 }: { item: ShareInfo; size?: number }) {
  const people = item.shared_from ? [item.shared_from] : (item.shared_with ?? []);
  if (people.length === 0) return null;
  const label = item.shared_from
    ? `Condiviso da ${displayName(item.shared_from)}`
    : `Condiviso con ${people.map((p) => displayName(p)).join(", ")}`;
  const shown = people.slice(0, 2);
  return (
    <span className="flex shrink-0 items-center -space-x-1" title={label}>
      <span className="sr-only">{label}</span>
      {shown.map((p) => (
        <FriendAvatar key={p.shareId} person={p} size={size} />
      ))}
      {people.length > shown.length ? <span className="pl-1.5 text-[11px] text-text-3" aria-hidden="true">+{people.length - shown.length}</span> : null}
    </span>
  );
}

import { initial, type Connection } from "@/lib/sharing/friends";

/** Cerchio con l'iniziale della persona: la indica accanto al nome, ora negli Amici, poi nelle cose condivise. */
export function FriendAvatar({ person, size = 28 }: { person: Pick<Connection, "name" | "email">; size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }}
      className="inline-flex shrink-0 items-center justify-center rounded-full border border-line-2 bg-surface-2 font-medium text-text-2"
    >
      {initial(person)}
    </span>
  );
}

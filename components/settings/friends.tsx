"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { Button, Field, inputClass } from "@/components/ui/form";
import { FriendAvatar } from "@/components/sharing/friend-avatar";
import { RequestCard } from "@/components/sharing/friend-requests";
import { useConnectionAction } from "@/components/sharing/use-connection-action";
import { requestFriend, useConnections } from "@/lib/data/friends";
import { normalizeEmail } from "@/lib/accounts/accounts";
import { displayName, emailProblem, groupConnections, requestMessage, type Connection } from "@/lib/sharing/friends";

/**
 * Impostazioni › Amici (D77): per chiunque usi l'app. Si aggiunge un amico con la sua email esatta,
 * e diventa amico solo quando accetta. Con gli amici, più avanti, si condividono eventi, attività e liste.
 */
export function FriendsSection() {
  const connections = useConnections();
  const groups = groupConnections(connections.data ?? []);

  return (
    <section id="amici" className="flex scroll-mt-6 flex-col gap-3">
      <h2 className="label-mono">Amici</h2>
      <div className="flex flex-col gap-4 border-t border-line pt-4">
        <AddFriendForm />
        {connections.isPending ? (
          <p className="text-sm text-text-2">Carico gli amici…</p>
        ) : connections.isError ? (
          <p className="text-sm text-gold">Per vedere gli amici serve la connessione.</p>
        ) : (
          <>
            {groups.incoming.length > 0 ? (
              <Group title="Ti chiedono l'amicizia">
                <ul className="flex flex-col gap-2">
                  {groups.incoming.map((c) => (
                    <RequestCard key={c.id} request={c} />
                  ))}
                </ul>
              </Group>
            ) : null}
            <Group title="I tuoi amici">
              {groups.friends.length === 0 ? (
                <p className="text-sm text-text-2">Ancora nessuno. Quando qualcuno accetta la tua richiesta, compare qui.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-line">
                  {groups.friends.map((c) => (
                    <FriendRow key={c.id} person={c} />
                  ))}
                </ul>
              )}
            </Group>
            {groups.outgoing.length > 0 ? (
              <Group title="Richieste inviate">
                <ul className="flex flex-col divide-y divide-line">
                  {groups.outgoing.map((c) => (
                    <OutgoingRow key={c.id} request={c} />
                  ))}
                </ul>
              </Group>
            ) : null}
            {groups.blocked.length > 0 ? (
              <Group title="Bloccati">
                <ul className="flex flex-col divide-y divide-line">
                  {groups.blocked.map((c) => (
                    <BlockedRow key={c.id} person={c} />
                  ))}
                </ul>
              </Group>
            ) : null}
          </>
        )}
      </div>
      <p className="text-xs leading-relaxed text-text-3">
        Nessuno può cercarti o vedere chi usa l&apos;app: serve la tua email esatta, e diventate amici solo se accetti. Con gli amici potrai condividere
        eventi, attività e liste della spesa, e anche lì ogni volta chi riceve sceglie se accettare.
      </p>
    </section>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs text-text-2">{title}</h3>
      {children}
    </div>
  );
}

function AddFriendForm() {
  const { session } = useAuth();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; warn: boolean } | null>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    const problem = emailProblem(email, session?.user.email);
    if (problem) return setNote({ text: problem, warn: true });
    setBusy(true);
    setNote(null);
    try {
      const result = await requestFriend(normalizeEmail(email));
      setNote({ text: requestMessage(result), warn: result !== "sent" && result !== "friends" });
      if (result === "sent" || result === "friends") setEmail("");
    } catch {
      setNote({ text: requestMessage("network"), warn: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={send} className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <Field label="Aggiungi un amico con la sua email" htmlFor="add-friend-email">
          <input
            id="add-friend-email"
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="nome@esempio.it"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
          />
        </Field>
        <Button type="submit" variant="primary" disabled={busy || !email.trim()}>
          {busy ? "Invio…" : "Chiedi"}
        </Button>
      </div>
      {note ? (
        <p role={note.warn ? "alert" : "status"} className={`text-sm ${note.warn ? "text-gold" : "text-text-2"}`}>
          {note.text}
        </p>
      ) : null}
    </form>
  );
}

function PersonLine({ person, extra }: { person: Connection; extra?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <FriendAvatar person={person} />
      <div className="flex min-w-0 flex-col">
        <span className="break-all text-sm">{displayName(person)}</span>
        {person.name || extra ? <span className="break-all text-xs text-text-3">{[person.name ? person.email : null, extra].filter(Boolean).join(" · ")}</span> : null}
      </div>
    </div>
  );
}

function FriendRow({ person }: { person: Connection }) {
  const { act, busy } = useConnectionAction();
  const [confirming, setConfirming] = useState(false);
  const disabled = busy === person.id;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
      <PersonLine person={person} />
      {confirming ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void act(person, "remove")} disabled={disabled}>
            Togli dagli amici
          </Button>
          <Button variant="quiet" onClick={() => void act(person, "block")} disabled={disabled}>
            Blocca
          </Button>
          <Button variant="quiet" onClick={() => setConfirming(false)} disabled={disabled}>
            Indietro
          </Button>
        </div>
      ) : (
        <Button variant="quiet" onClick={() => setConfirming(true)}>
          Modifica
        </Button>
      )}
    </li>
  );
}

function OutgoingRow({ request }: { request: Connection }) {
  const { act, busy } = useConnectionAction();
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
      <PersonLine person={request} extra="in attesa" />
      <Button variant="quiet" onClick={() => void act(request, "withdraw")} disabled={busy === request.id}>
        Ritira
      </Button>
    </li>
  );
}

function BlockedRow({ person }: { person: Connection }) {
  const { act, busy } = useConnectionAction();
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
      <PersonLine person={person} />
      <Button variant="quiet" onClick={() => void act(person, "unblock")} disabled={busy === person.id}>
        Sblocca
      </Button>
    </li>
  );
}

"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Field, inputClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icon";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { FriendAvatar } from "@/components/sharing/friend-avatar";
import { SharePanel } from "@/components/sharing/share-panel";
import { useShareAction } from "@/components/sharing/use-share-action";
import { useShares } from "@/lib/data/shares";
import { createMovieList, deleteMovieList, renameMovieList } from "@/lib/data/movies";
import { createSublist, deleteSublist, renameSublist } from "@/lib/data/shopping";
import { listNameProblem, receivedLabel, type ListTab, type SublistKind } from "@/lib/shopping/sublists";

/** Cosa cambia tra le liste della Spesa e quelle dei Film: testi, scritture sul database, cosa si ricarica. */
const SCOPES = {
  shopping: {
    nav: "Liste della Spesa",
    placeholder: "Cena di sabato",
    hint: "Una lista dentro la Spesa, che puoi condividere con un amico. La Spesa principale resta solo tua.",
    deleteLabel: "Elimina con gli articoli",
    create: createSublist,
    rename: renameSublist,
    remove: deleteSublist,
    refresh: ["shopping-items"],
  },
  movies: {
    nav: "Liste dei Film",
    placeholder: "Serata con Cleo",
    hint: "Una lista dentro Film, che puoi condividere con un amico. La lista Film principale resta solo tua.",
    deleteLabel: "Elimina con i film",
    create: createMovieList,
    rename: renameMovieList,
    remove: deleteMovieList,
    refresh: ["movies"],
  },
} as const;

/** Le liste della Spesa (D77): la principale, le proprie sottoliste, quelle ricevute; più «Nuova lista». */
export function ListTabs({ tabs, current, onSelect, scope = "shopping" }: { tabs: ListTab[]; current: string | undefined; onSelect: (id: string) => void; scope?: SublistKind }) {
  const [creating, setCreating] = useState(false);
  const sc = SCOPES[scope];
  return (
    <>
      <nav aria-label={sc.nav} className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 md:-mx-10 md:px-10">
        {tabs.map((t) => {
          const on = t.id === current;
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(t.id)}
              className={`flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm ${
                on ? "border-line-2 bg-surface-2 text-text" : "border-line text-text-2 hover:bg-surface-2"
              }`}
            >
              {t.from ? <FriendAvatar person={t.from} size={18} /> : null}
              {t.name}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-dashed border-line-2 px-3.5 text-sm text-text-2 hover:bg-surface-2"
        >
          <Icon name="plus" size={14} />
          Nuova lista
        </button>
      </nav>
      {creating ? (
        <ListNameSheet
          title="Nuova lista"
          existing={tabs.filter((t) => t.kind === "own").map((t) => t.name)}
          scope={scope}
          onClose={() => setCreating(false)}
          onSave={async (name) => {
            const id = await sc.create(name);
            onSelect(id);
          }}
        />
      ) : null}
    </>
  );
}

/** Nome di una sottolista, nuova o da rinominare. Serve la rete. */
function ListNameSheet({
  title,
  initial = "",
  existing,
  scope,
  onSave,
  onClose,
}: {
  title: string;
  initial?: string;
  existing: string[];
  scope: SublistKind;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const problem = listNameProblem(name, existing.filter((e) => e !== initial), scope);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await onSave(name.trim());
      await qc.invalidateQueries({ queryKey: ["lists"] });
      onClose();
    } catch {
      setError("Non salvata: serve la connessione. Riprova.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={title} isOpen onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Nome" htmlFor="sublist-name">
          <input
            id="sublist-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            placeholder={SCOPES[scope].placeholder}
            autoComplete="off"
            enterKeyHint="done"
            className={inputClass}
          />
        </Field>
        <p className="text-xs text-text-3">{SCOPES[scope].hint}</p>
        {error ? (
          <p role="alert" className="text-sm text-gold">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" disabled={busy}>
          Salva
        </Button>
      </form>
    </Sheet>
  );
}

/**
 * Sopra gli articoli di una sottolista: per una propria, «Condividi», «Rinomina» ed «Elimina»; per una ricevuta,
 * da chi arriva, cosa si può fare ed «Esci».
 */
export function SublistHeader({ tab, ownNames, onGone, scope = "shopping" }: { tab: ListTab; ownNames: string[]; onGone: () => void; scope?: SublistKind }) {
  const sc = SCOPES[scope];
  const qc = useQueryClient();
  const toast = useToast();
  const shares = useShares().data ?? [];
  const { act, busy } = useShareAction();
  const [renaming, setRenaming] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (tab.kind === "main") return null;

  if (tab.kind === "received") {
    const share = shares.find((s) => s.id === tab.shareId);
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-line px-3.5 py-2">
        <p className="flex items-center gap-2 text-sm text-text-2">
          {tab.from ? <FriendAvatar person={tab.from} size={22} /> : null}
          {receivedLabel(tab)}
        </p>
        {share ? (
          <Button
            variant="quiet"
            disabled={busy === share.id}
            onClick={() =>
              void act(share, "leave").then((ok) => {
                if (ok) onGone();
              })
            }
          >
            Esci
          </Button>
        ) : null}
      </div>
    );
  }

  async function remove() {
    try {
      await sc.remove(tab.id);
      await qc.invalidateQueries({ queryKey: ["lists"] });
      for (const key of sc.refresh) await qc.invalidateQueries({ queryKey: [key] });
      toast({ message: `Lista «${tab.name}» eliminata` });
      onGone();
    } catch {
      toast({ message: "Non eliminata: serve la connessione. Riprova.", tone: "warn" });
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-[14px] border border-line px-3.5 py-2">
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="quiet" onClick={() => setSharing(!sharing)}>
          {sharing ? "Chiudi" : "Condividi"}
        </Button>
        <Button variant="quiet" onClick={() => setRenaming(true)}>
          Rinomina
        </Button>
        {confirmDelete ? (
          <>
            <Button onClick={() => void remove()}>{sc.deleteLabel}</Button>
            <Button variant="quiet" onClick={() => setConfirmDelete(false)}>
              Annulla
            </Button>
          </>
        ) : (
          <Button variant="quiet" onClick={() => setConfirmDelete(true)}>
            Elimina
          </Button>
        )}
      </div>
      {sharing ? <SharePanel type="list" id={tab.id} listKind={scope} /> : null}
      {renaming ? (
        <ListNameSheet
          title="Rinomina la lista"
          initial={tab.name}
          existing={ownNames}
          scope={scope}
          onClose={() => setRenaming(false)}
          onSave={(name) => sc.rename(tab.id, name)}
        />
      ) : null}
    </div>
  );
}

"use client";

import { useState } from "react";
import { Button, Field, inputClass } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import { departmentStyle } from "@/components/shopping/product-icon";
import { DEPARTMENTS, NO_DEPARTMENT, departmentOf } from "@/lib/shopping/list";
import { urgentTaskTitle } from "@/lib/shopping/urgent";
import type { ShoppingItem } from "@/lib/supabase/types";

type Change = Pick<ShoppingItem, "name" | "quantity" | "department" | "urgent">;

export function ItemEditor({
  item,
  onSave,
  onDelete,
  onClose,
  lists = [],
  onMove,
  ownItem = true,
}: {
  item: ShoppingItem;
  onSave: (change: Change) => void;
  onDelete: () => void;
  onClose: () => void;
  /** Le liste in cui si può spostare l'articolo (la Spesa e le proprie sottoliste, D77). */
  lists?: { id: string; name: string }[];
  onMove?: (listId: string, listName: string) => void;
  /** Falso per un articolo di una lista ricevuta: niente «Urgente», che resta di chi possiede la lista. */
  ownItem?: boolean;
}) {
  const [name, setName] = useState(item.name);
  const [quantity, setQuantity] = useState(item.quantity ?? "");
  // Senza un reparto scelto si parte da quello riconosciuto dal nome.
  const [department, setDepartment] = useState(() => departmentOf(item.name, item.department));
  const [urgent, setUrgent] = useState(item.urgent);
  const [listId, setListId] = useState(item.list_id);

  // Un reparto arrivato da fuori (non tra quelli proposti) resta selezionabile.
  const known = (DEPARTMENTS as readonly string[]).includes(item.department ?? "");
  const options: (string | null)[] = [...DEPARTMENTS, ...(item.department && !known ? [item.department] : []), null];

  return (
    <Sheet title="Modifica articolo" isOpen onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onSave({ name: name.trim(), quantity: quantity.trim() || null, department, urgent });
          const target = lists.find((l) => l.id === listId);
          if (target && listId !== item.list_id) onMove?.(target.id, target.name);
          onClose();
        }}
      >
        <div className="flex gap-3">
          <Field label="Nome" htmlFor="shopping-name">
            <input
              id="shopping-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              enterKeyHint="done"
              className={inputClass}
            />
          </Field>
          <div className="flex w-28 shrink-0">
            <Field label="Quantità" htmlFor="shopping-quantity">
              <input
                id="shopping-quantity"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="2, 500 g…"
                autoComplete="off"
                enterKeyHint="done"
                className={inputClass}
              />
            </Field>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span id="shopping-department" className="text-xs text-text-2">
            Reparto
          </span>
          <div role="group" aria-labelledby="shopping-department" className="flex flex-wrap gap-1.5">
            {options.map((option) => {
              const on = department === option;
              return (
                <button
                  key={option ?? NO_DEPARTMENT}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setDepartment(option)}
                  style={departmentStyle(option)}
                  className={`flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm ${
                    on ? "dept-tint text-text" : "border-line-2 text-text-2"
                  }`}
                >
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-(--dept)" />
                  {option ?? NO_DEPARTMENT}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-text-3">La prossima volta questo articolo andrà da solo nel suo reparto.</p>
        </div>

        {lists.length > 1 && onMove ? (
          <Field label="Lista" htmlFor="shopping-list">
            <select id="shopping-list" value={listId} onChange={(e) => setListId(e.target.value)} className={inputClass}>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        {ownItem ? (
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            aria-pressed={urgent}
            onClick={() => setUrgent(!urgent)}
            className={`flex min-h-11 items-center gap-2.5 self-start rounded-xl border px-3 text-sm ${
              urgent ? "border-gold text-gold" : "border-line-2 text-text-2"
            }`}
          >
            <span aria-hidden="true" className={`size-1.5 rounded-full ${urgent ? "bg-gold" : "bg-text-3"}`} />
            Urgente
          </button>
          <p className="text-xs text-text-3">
            {item.checked
              ? "È già nel carrello."
              : urgent
                ? `In Oggi trovi “${urgentTaskTitle(name || item.name)}”, da fare entro dopodomani.`
                : "Diventa un'attività da fare entro due giorni."}
          </p>
        </div>
        ) : null}

        <div className="flex items-center justify-between gap-2">
          <Button
            variant="quiet"
            onClick={() => {
              onDelete();
              onClose();
            }}
          >
            Elimina
          </Button>
          <Button type="submit" variant="primary" disabled={!name.trim()}>
            Salva
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

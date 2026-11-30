"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/ui/toast";
import { localDateString } from "../dates/today";
import { uuidv7 } from "../ids";
import { normalizeName, parseEntry, type Entry } from "../shopping/entry";
import { learnedDepartment } from "../shopping/list";
import { itemRenamedOps, itemsRemovedOps, itemsRestoredOps, itemToggledOps, setUrgentOps } from "../shopping/urgent";
import type { ProductMemory, ShoppingItem } from "../supabase/types";
import type { Op } from "../sync/ops";
import { useTimezone } from "./hooks";
import {
  fetchPantryItems,
  fetchProductMemory,
  fetchShoppingItems,
  insertShoppingItem,
  shoppingListId,
  subscribeToShoppingItems,
  updateShoppingItems,
  type ShoppingPatch,
} from "./shopping";

const ITEMS_KEY = ["shopping-items"];
const MEMORY_KEY = ["product-memory"];
const PANTRY_KEY = ["pantry-items"];

export function useShoppingItems() {
  const qc = useQueryClient();
  // La lettura restituisce i dati del server con sopra le modifiche in attesa: ricaricare non le cancella.
  useEffect(
    () =>
      subscribeToShoppingItems(() => {
        qc.invalidateQueries({ queryKey: ITEMS_KEY });
        qc.invalidateQueries({ queryKey: MEMORY_KEY });
        qc.invalidateQueries({ queryKey: PANTRY_KEY });
      }),
    [qc],
  );
  return useQuery({ queryKey: ITEMS_KEY, queryFn: fetchShoppingItems });
}

/** In casa (Pasti): ciò che è stato comprato e non è ancora finito. */
export function usePantryItems() {
  return useQuery({ queryKey: PANTRY_KEY, queryFn: fetchPantryItems });
}

export function useProductMemory() {
  return useQuery({ queryKey: MEMORY_KEY, queryFn: fetchProductMemory, staleTime: 5 * 60_000 });
}

export function useInvalidateShopping() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ITEMS_KEY });
    qc.invalidateQueries({ queryKey: MEMORY_KEY });
  };
}

/** Azioni sulla lista: l'interfaccia si aggiorna subito, l'invio al server segue appena c'è rete. */
export function useShoppingActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const tz = useTimezone();

  async function apply(write: () => Promise<void>): Promise<boolean> {
    try {
      await write();
      return true;
    } catch {
      // La outbox non è scrivibile oppure la lista non è mai stata scaricata su questo dispositivo.
      toast({ message: "Modifica non salvata. Riprova.", tone: "warn" });
      return false;
    }
  }

  const patch = (items: ShoppingItem[], change: ShoppingPatch, also: Op[] = []) => apply(() => updateShoppingItems(items, change, also));

  /**
   * Aggiunge ciò che è stato scritto, nella Spesa o in una sottolista (`list`, D77); se l'articolo è già da
   * comprare in quella lista non lo duplica.
   */
  function add(input: string | Entry, list?: string) {
    const entry = typeof input === "string" ? parseEntry(input) : input;
    if (!entry.name) return Promise.resolve(false);
    const name = normalizeName(entry.name);
    const inList = (i: ShoppingItem) => (list ? i.list_id === list : true);
    if (qc.getQueryData<ShoppingItem[]>(ITEMS_KEY)?.some((i) => inList(i) && !i.checked && normalizeName(i.name) === name)) {
      toast({ message: `${entry.name} è già in lista` });
      return Promise.resolve(true);
    }
    const memory = qc.getQueryData<ProductMemory[]>(MEMORY_KEY) ?? [];
    const item: Omit<ShoppingItem, "list_id"> = {
      id: uuidv7(),
      ...entry,
      department: learnedDepartment(entry.name, memory),
      checked: false,
      checked_at: null,
      finished_at: null,
      urgent: false,
      task_id: null,
      deleted_at: null,
      created_at: new Date().toISOString(),
    };
    return apply(async () => insertShoppingItem({ ...item, list_id: list ?? (await shoppingListId()) }));
  }

  /** Sposta un articolo tra la Spesa e una propria sottolista (D77), con Annulla. */
  async function move(item: ShoppingItem, list: string, listName: string) {
    if (item.list_id === list) return;
    const from = item.list_id;
    const ok = await patch([item], { list_id: list });
    if (ok) toast({ message: `${item.name} → ${listName}`, actionLabel: "Annulla", onAction: () => void patch([{ ...item, list_id: list }], { list_id: from }) });
  }

  /** Spuntare un articolo urgente completa anche la sua attività (e viceversa). */
  function toggle(item: ShoppingItem) {
    const now = new Date().toISOString();
    const checked = !item.checked;
    return patch([item], checked ? { checked, checked_at: now } : { checked, checked_at: null }, itemToggledOps(item, checked, now));
  }

  async function remove(items: ShoppingItem[], message: string) {
    const now = new Date().toISOString();
    const ok = await patch(items, { deleted_at: now }, itemsRemovedOps(items, now));
    if (!ok) return;
    toast({
      message,
      actionLabel: "Annulla",
      onAction: () => patch(items, { deleted_at: null }, itemsRestoredOps(items)),
    });
  }

  /** Salva il foglio di modifica. Urgente crea l'attività "Comprare …" entro due giorni; toglierlo la elimina. */
  async function edit(item: ShoppingItem, change: Pick<ShoppingItem, "name" | "quantity" | "department" | "urgent">) {
    const { urgent, ...fields } = change;
    const now = new Date();
    const urgentOps = setUrgentOps({ ...item, name: fields.name }, urgent, uuidv7(), localDateString(now, tz), now.toISOString());
    const ok = await patch([item], fields, [...(fields.name === item.name ? [] : itemRenamedOps(item, fields.name)), ...urgentOps]);
    if (ok && urgent && !item.urgent && !item.checked) toast({ message: `${fields.name}: da comprare entro dopodomani` });
    return ok;
  }

  /**
   * Finito: l'ingrediente esce da "In casa" (tutti gli acquisti di quel prodotto) e torna nella Spesa,
   * se non c'è già da comprare. Annulla fa entrambe le cose al contrario.
   */
  async function finish(name: string, items: ShoppingItem[]) {
    const ok = await patch(items, { finished_at: new Date().toISOString() });
    if (!ok) return;
    const key = normalizeName(name);
    // Nei Pasti la lista può non essere ancora in memoria: la legge prima, per non aggiungere un doppione.
    const current = await qc.ensureQueryData({ queryKey: ITEMS_KEY, queryFn: fetchShoppingItems }).catch(() => undefined);
    const listed = current?.some((i) => !i.checked && normalizeName(i.name) === key);
    let added: ShoppingItem | null = null;
    if (!listed) {
      const latest = items.reduce((a, b) => ((b.checked_at ?? b.created_at) > (a.checked_at ?? a.created_at) ? b : a));
      const item: ShoppingItem = {
        id: uuidv7(),
        list_id: latest.list_id,
        name: name.trim(),
        quantity: latest.quantity,
        department: latest.department,
        checked: false,
        checked_at: null,
        finished_at: null,
        urgent: false,
        task_id: null,
        deleted_at: null,
        created_at: new Date().toISOString(),
      };
      if (await apply(() => insertShoppingItem(item))) added = item;
    }
    toast({
      message: added ? `${name}: finito, aggiunto alla Spesa` : `${name}: finito`,
      actionLabel: "Annulla",
      onAction: () => {
        void patch(items, { finished_at: null });
        if (added) void patch([added], { deleted_at: new Date().toISOString() });
      },
    });
  }

  return {
    add,
    move,
    toggle,
    finish,
    edit,
    remove: (item: ShoppingItem) => remove([item], "Articolo eliminato"),
    clearChecked: (checked: ShoppingItem[]) =>
      remove(checked, checked.length === 1 ? "1 articolo tolto dalla lista" : `${checked.length} articoli tolti dalla lista`),
  };
}

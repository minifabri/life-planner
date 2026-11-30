import { uuidv7 } from "../ids";
import { parseEntry } from "../shopping/entry";
import { getSupabase } from "../supabase/client";
import type { ProductMemory, ShoppingItem } from "../supabase/types";
import { commit, withPendingPantry, withPendingShopping } from "../sync/engine";
import { byId, type Op } from "../sync/ops";
import { listId } from "./api";
import { currentUserId } from "./shares";

function check<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

const ITEM_COLUMNS = "id, owner_id, created_by, list_id, name, quantity, department, checked, checked_at, finished_at, urgent, task_id, deleted_at, created_at";

export async function fetchShoppingItems(): Promise<ShoppingItem[]> {
  return withPendingShopping(
    check(await getSupabase().from("shopping_items").select(ITEM_COLUMNS).is("deleted_at", null).order("created_at")),
  );
}

/** In casa: gli articoli comprati e non ancora finiti, compresi quelli già tolti dalla lista. */
export async function fetchPantryItems(): Promise<ShoppingItem[]> {
  const me = await currentUserId();
  // Solo le proprie: ciò che un amico compra dalla sua lista condivisa (D77) non è in casa mia.
  let query = getSupabase().from("shopping_items").select(ITEM_COLUMNS).eq("checked", true).is("finished_at", null);
  if (me) query = query.eq("owner_id", me);
  return withPendingPantry(check(await query.order("created_at")));
}

/** Il catalogo appreso: lo aggiorna il database a ogni articolo aggiunto, modificato o spuntato. */
export async function fetchProductMemory(): Promise<ProductMemory[]> {
  return check(await getSupabase().from("product_memory").select("id, display_name, department, use_count, last_used_at"));
}

export function shoppingListId(): Promise<string> {
  return listId("shopping");
}

export type NewShoppingItem = Pick<ShoppingItem, "id" | "list_id" | "name" | "quantity" | "department">;

/** Senza reparto l'articolo eredita dal database quello imparato per lo stesso nome. */
export async function insertShoppingItem(item: NewShoppingItem): Promise<void> {
  await commit([{ kind: "insert", table: "shopping_items", row: item }]);
}

/** Aggiunge ciò che è stato scritto ("2 latte" → latte, quantità 2) e restituisce l'id. */
export async function createShoppingItem(text: string): Promise<string> {
  const id = uuidv7();
  await insertShoppingItem({ id, list_id: await shoppingListId(), ...parseEntry(text), department: null });
  return id;
}

export type ShoppingPatch = Partial<Pick<ShoppingItem, "list_id" | "name" | "quantity" | "department" | "checked" | "checked_at" | "finished_at" | "deleted_at">>;

/** Crea una lista dentro la Spesa (D77). Serve la rete, come le condivisioni. */
export async function createSublist(name: string): Promise<string> {
  const id = uuidv7();
  const { error } = await getSupabase().from("lists").insert({ id, kind: "shopping", name: name.trim(), parent_id: await shoppingListId() });
  if (error) throw new Error(error.message);
  return id;
}

export async function renameSublist(id: string, name: string): Promise<void> {
  const { error } = await getSupabase().from("lists").update({ name: name.trim() }).eq("id", id).not("parent_id", "is", null);
  if (error) throw new Error(error.message);
}

/** Elimina una sottolista con i suoi articoli e le sue condivisioni. Non si annulla. */
export async function deleteSublist(id: string): Promise<void> {
  const { error } = await getSupabase().from("lists").delete().eq("id", id).not("parent_id", "is", null);
  if (error) throw new Error(error.message);
}

/**
 * Modifica più articoli insieme. Passare gli articoli interi permette di rimetterli subito in lista (annulla).
 * `also` sono le modifiche che vanno insieme, come quelle alle attività degli articoli urgenti.
 */
export async function updateShoppingItems(items: (Pick<ShoppingItem, "id"> | ShoppingItem)[], patch: ShoppingPatch, also: Op[] = []): Promise<void> {
  await commit([
    ...items.map((item) => ({
      kind: "update" as const,
      table: "shopping_items" as const,
      patch,
      where: byId(item.id),
      snapshot: "name" in item ? { ...item, ...patch } : undefined,
    })),
    ...also,
  ]);
}

/** Avvisa a ogni modifica della lista fatta altrove (un altro dispositivo aperto). Restituisce come smettere. */
export function subscribeToShoppingItems(onChange: () => void): () => void {
  const supabase = getSupabase();
  const channel = supabase
    .channel("shopping-items")
    .on("postgres_changes", { event: "*", schema: "public", table: "shopping_items" }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

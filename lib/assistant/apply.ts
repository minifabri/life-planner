// Salva ciò che il dot ha proposto e restituisce l'Annulla (incremento 57). Usa le stesse funzioni di scrittura delle
// schermate (outbox, offline-first): il server del dot non scrive mai.
import { createEvent, createTask, softDelete } from "../data/api";
import { addMeal } from "../data/meals";
import { addMovie } from "../data/movies";
import { createPlan } from "../data/outfits";
import { commit } from "../sync/engine";
import { byId } from "../sync/ops";
import { manualDraft } from "../movies/movies";
import { removeMeal } from "../data/meals";
import { insertShoppingItem, shoppingListId } from "../data/shopping";
import { createWishlistItems } from "../data/wishlist";
import { uuidv7 } from "../ids";
import type { Proposal } from "./proposals";

export type Undo = () => Promise<void>;

export async function applyProposal(p: Proposal, today: string, time = "00:00"): Promise<Undo> {
  switch (p.kind) {
    case "meal": {
      const r = p.rows[0];
      const meal = await addMeal(r.date, r.slot, r.name, r.prep_mode, { today, time });
      return () => removeMeal(meal);
    }
    case "movie": {
      const r = p.rows[0];
      const id = await addMovie({ ...manualDraft(r.title), year: r.year });
      return () => commit([{ kind: "delete", table: "movies", where: byId(id) }]);
    }
    case "outfit": {
      const r = p.rows[0];
      const id = await createPlan({ date: r.date, event_id: null, label: r.label, outfit_id: null, item_ids: r.item_ids });
      return () => commit([{ kind: "delete", table: "outfit_plans", where: byId(id) }]);
    }
    case "task": {
      const { source: _source, ...row } = p.rows[0];
      void _source;
      const id = await createTask({ ...row, area_id: null }, { kind: "none" }, today);
      return () => softDelete("tasks", id);
    }
    case "event": {
      const { source: _source, ...row } = p.rows[0];
      void _source;
      const id = await createEvent({ ...row, rrule: null, area_id: null });
      return () => softDelete("events", id);
    }
    case "shopping": {
      const list = await shoppingListId();
      const ids: string[] = [];
      for (const r of p.rows) {
        const id = uuidv7();
        await insertShoppingItem({ id, list_id: list, name: r.name, quantity: r.quantity, department: null });
        ids.push(id);
      }
      return async () => {
        for (const id of ids) await softDelete("shopping_items", id);
      };
    }
    case "wishlist": {
      const ids = await createWishlistItems(p.rows.map((r) => ({ ...r, image_url: null })));
      return async () => {
        for (const id of ids) await softDelete("wishlist_items", id);
      };
    }
  }
}

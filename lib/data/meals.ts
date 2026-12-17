import { addDays, type LocalDate } from "../dates/local";
import { deterministicId, uuidv7 } from "../ids";
import {
  addMealOps,
  hideIdeaOp,
  normalizeMealName,
  reminderSchedule,
  rememberMealOp,
  removeMealOps,
  renameMealOps,
  setCondimentsOps,
  setEatenOutOps,
  setModeOps,
  setNutrientsOps,
  setPreparedOps,
  snoozeIdeaOp,
  type Clock,
} from "../meals/rules";
import { confirmEatenOps, restoreMealOps, skipPrepOps, unconfirmEatenOps, unskipPrepOps } from "../meals/followup";
import { getSupabase } from "../supabase/client";
import type { MealMemory, MealPlan, MealSlot, Nutrient, PrepMode } from "../supabase/types";
import { commit, currentOwner, withPendingMealMemory, withPendingMeals } from "../sync/engine";
import type { Op } from "../sync/ops";
import { queryClient } from "./query-client";

function check<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

/** I pasti dei sette giorni da `from`. */
export async function fetchMeals(from: LocalDate): Promise<MealPlan[]> {
  return withPendingMeals(
    check(
      await getSupabase()
        .from("meal_plans")
        .select("id, date, slot, name, prep_mode, eaten_out, condiments, prepared, prepared_at, reminder_task_id")
        .gte("date", from)
        .lte("date", addDays(from, 6)),
    ),
    from,
  );
}

export async function fetchMealMemory(): Promise<MealMemory[]> {
  return withPendingMealMemory(
    check(
      await getSupabase()
        .from("meal_memory")
        .select("id, slot, name_normalized, display_name, default_prep_mode, use_count, last_used_at, nutrients, hidden_at, snoozed_until"),
    ),
  );
}

export const mealsQuery = (from: LocalDate) => ({ queryKey: ["meals", from], queryFn: () => fetchMeals(from) });
export const mealMemoryQuery = { queryKey: ["meal-memory"], queryFn: fetchMealMemory, staleTime: 5 * 60_000 };

/** Una riga per piatto e momento: l'id nasce dal nome, così due dispositivi offline non ne creano due. */
async function memoryId(slot: MealSlot, name: string): Promise<string> {
  return deterministicId(`meal-memory:${await currentOwner()}:${slot}:${normalizeMealName(name)}`);
}

function knownMemory(): MealMemory[] {
  return queryClient.getQueryData<MealMemory[]>(["meal-memory"]) ?? [];
}

/**
 * Ricorda il piatto in questo momento. Con `nutrients` dato salva anche la correzione dei nutrienti
 * (`null` = di nuovo dal nome), su questa riga e sulle altre con lo stesso nome.
 */
async function rememberOps(slot: MealSlot, name: string, mode: PrepMode, now: string, nutrients?: Nutrient[] | null): Promise<Op[]> {
  const id = await memoryId(slot, name);
  const memory = knownMemory();
  const remember = rememberMealOp(id, slot, name, mode, memory.find((m) => m.id === id), now, nutrients);
  if (nutrients === undefined) return [remember];
  return [remember, ...setNutrientsOps(memory.filter((m) => m.id !== id), id, slot, name, mode, nutrients).filter((op) => op.kind === "update")];
}

/** Corregge i nutrienti di un piatto senza contarlo come un uso in più. */
async function nutrientsOps(slot: MealSlot, name: string, mode: PrepMode, nutrients: Nutrient[] | null): Promise<Op[]> {
  return setNutrientsOps(knownMemory(), await memoryId(slot, name), slot, name, mode, nutrients);
}

/** Un pasto mangiato fuori (`out`) non entra tra i ricorrenti e può non avere un nome. I condimenti restano del pasto, non del piatto. */
export async function addMeal(
  date: LocalDate,
  slot: MealSlot,
  name: string,
  mode: PrepMode,
  clock: Clock,
  nutrients?: Nutrient[] | null,
  out = false,
  condiments = "",
): Promise<MealPlan> {
  const meal = { id: uuidv7(), date, slot, name, prep_mode: out ? ("ready" as const) : mode, eaten_out: out, condiments };
  const taskId = uuidv7();
  const memory = out ? (name && nutrients !== undefined ? await nutrientsOps(slot, name, "ready", nutrients) : []) : await rememberOps(slot, name, mode, new Date().toISOString(), nutrients);
  await commit([...addMealOps(meal, taskId, clock), ...memory]);
  // Restituisce il pasto com'è stato salvato, con l'attività di preparazione se è nata: serve a chi vuole annullare.
  return { ...meal, prepared: false, prepared_at: null, reminder_task_id: meal.prep_mode === "to_prep" && reminderSchedule(date, slot, clock) ? taskId : null };
}

export async function setMealMode(meal: MealPlan, mode: PrepMode, clock: Clock): Promise<void> {
  await commit(setModeOps(meal, mode, uuidv7(), clock, new Date().toISOString()));
}

export async function setMealPrepared(meal: MealPlan, prepared: boolean): Promise<void> {
  await commit(setPreparedOps(meal, prepared, new Date().toISOString()));
}

/**
 * Salva il foglio di un pasto: piatto, "mangiato fuori", condimenti e nutrienti corretti (`undefined` = non toccati).
 * Un piatto nuovo, o uno che non è più fuori, entra tra i ricorrenti; uno mangiato fuori no.
 */
export async function saveMeal(meal: MealPlan, name: string, out: boolean, condiments: string, nutrients?: Nutrient[] | null): Promise<void> {
  const now = new Date().toISOString();
  const outOps = [...setEatenOutOps(meal, out, now), ...setCondimentsOps(meal, condiments)];
  // Passando a fuori l'attività è già eliminata: il nuovo nome non ha note da aggiornare.
  const ops: Op[] = [...outOps, ...(name === meal.name ? [] : renameMealOps(out ? { ...meal, reminder_task_id: null } : meal, name))];
  if (!out && (name !== meal.name || meal.eaten_out)) ops.push(...(await rememberOps(meal.slot, name, meal.prep_mode, now, nutrients)));
  else if (name && nutrients !== undefined) ops.push(...(await nutrientsOps(meal.slot, name, meal.prep_mode, nutrients)));
  if (ops.length > 0) await commit(ops);
}

/** "Non proporre" nelle Idee di un momento; `hidden` falso lo rimette. */
export async function hideMealIdea(slot: MealSlot, name: string, mode: PrepMode, hidden: boolean): Promise<void> {
  const id = await memoryId(slot, name);
  await commit([hideIdeaOp(id, slot, name, mode, knownMemory().find((m) => m.id === id), hidden ? new Date().toISOString() : null)]);
}

/** "Meno spesso" nelle Idee di un momento: fuori fino a `until` compreso; `null` lo rimette. */
export async function snoozeMealIdea(slot: MealSlot, name: string, mode: PrepMode, until: LocalDate | null): Promise<void> {
  const id = await memoryId(slot, name);
  await commit([snoozeIdeaOp(id, slot, name, mode, knownMemory().find((m) => m.id === id), until)]);
}

export async function removeMeal(meal: MealPlan): Promise<void> {
  await commit(removeMealOps(meal, new Date().toISOString()));
}

/** "No, non l'ho preparato" (domanda in Oggi): l'attività di preparazione di un pasto passato si chiude. */
export async function skipMealPrep(meal: MealPlan): Promise<void> {
  const ops = skipPrepOps(meal);
  if (ops.length > 0) await commit(ops);
}

export async function unskipMealPrep(meal: MealPlan): Promise<void> {
  const ops = unskipPrepOps(meal);
  if (ops.length > 0) await commit(ops);
}

/** "Ieri hai mangiato come previsto? Sì": i pasti da preparare risultano preparati. */
export async function confirmMealsEaten(meals: MealPlan[]): Promise<void> {
  const ops = confirmEatenOps(meals, new Date().toISOString());
  if (ops.length > 0) await commit(ops);
}

/** Annulla di `confirmMealsEaten`, con i pasti com'erano prima. */
export async function unconfirmMealsEaten(meals: MealPlan[]): Promise<void> {
  const ops = unconfirmEatenOps(meals, new Date().toISOString());
  if (ops.length > 0) await commit(ops);
}

/** Annulla di un pasto saltato (eliminato): torna com'era. */
export async function restoreMeal(meal: MealPlan): Promise<void> {
  await commit(restoreMealOps(meal));
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth/auth-provider";
import { getSupabase } from "../supabase/client";
import type { Attention } from "../supabase/types";
import type { Share, ShareAnswer, ShareResult, ShareTarget } from "../sharing/shares";
import { queryClient } from "./query-client";

/**
 * Condivisione con consenso (D77): sempre con la rete, come gli Amici. Le scritture passano dalle funzioni
 * del database (`share_item`, `respond_share`, `set_share_prefs`), la lettura da `my_shares()`.
 * Le cose condivise arrivano nelle letture normali grazie alla RLS; qui ci sono solo le condivisioni.
 */
export const SHARES_KEY = ["shares"] as const;

const RESULTS: readonly ShareResult[] = ["sent", "already", "not_friend", "not_allowed"];

export async function fetchShares(): Promise<Share[]> {
  const { data, error } = await getSupabase().rpc("my_shares");
  if (error) throw new Error(error.message);
  return (data ?? []) as Share[];
}

const sharesQuery = { queryKey: SHARES_KEY, queryFn: fetchShares, staleTime: 30_000 };

/** Le condivisioni, da cache se recenti; senza rete quelle già note, o nessuna. */
export async function currentShares(): Promise<Share[]> {
  try {
    return await queryClient.fetchQuery(sharesQuery);
  } catch {
    return queryClient.getQueryData<Share[]>(SHARES_KEY) ?? [];
  }
}

/** L'id di chi usa l'app, per distinguere le proprie righe da quelle condivise. */
export async function currentUserId(): Promise<string | null> {
  const { data } = await getSupabase().auth.getSession();
  return data.session?.user.id ?? null;
}

export function useShares() {
  const { session } = useAuth();
  return useQuery({ ...sharesQuery, enabled: !!session });
}

/** Dopo un cambiamento: le condivisioni e le viste che mostrano le cose condivise. */
async function refresh() {
  await queryClient.invalidateQueries({ queryKey: SHARES_KEY });
  await queryClient.invalidateQueries({ queryKey: ["events"] });
  await queryClient.invalidateQueries({ queryKey: ["tasks"] });
  await queryClient.invalidateQueries({ queryKey: ["lists"] });
  await queryClient.invalidateQueries({ queryKey: ["shopping-items"] });
  await queryClient.invalidateQueries({ queryKey: ["movies"] });
}

export async function shareItem(type: ShareTarget, id: string, recipient: string, role: "view" | "edit" = "view"): Promise<ShareResult> {
  const { data, error } = await getSupabase().rpc("share_item", { p_type: type, p_id: id, p_recipient: recipient, p_role: role });
  if (error) throw new Error(error.message);
  await refresh();
  return RESULTS.find((r) => r === data) ?? "sent";
}

export async function respondShare(id: string, answer: ShareAnswer): Promise<void> {
  const { error } = await getSupabase().rpc("respond_share", { p_id: id, p_answer: answer });
  await refresh();
  if (error) throw new Error(error.message);
}

/** Per le liste: «Può modificare» o sola vista, anche dopo aver condiviso. */
export async function setShareRole(id: string, role: "view" | "edit"): Promise<void> {
  const { error } = await getSupabase().rpc("set_share_role", { p_id: id, p_role: role });
  await refresh();
  if (error) throw new Error(error.message);
}

export async function setSharePrefs(id: string, areaId: string | null, attention: Attention | null): Promise<void> {
  const { error } = await getSupabase().rpc("set_share_prefs", { p_id: id, p_area_id: areaId, p_attention: attention });
  await refresh();
  if (error) throw new Error(error.message);
}

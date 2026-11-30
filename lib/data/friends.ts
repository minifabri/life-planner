"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth/auth-provider";
import { getSupabase } from "../supabase/client";
import type { Connection, ConnectionAnswer, RequestResult } from "../sharing/friends";
import { queryClient } from "./query-client";

/**
 * Amici (D77): sempre con la rete, come le Impostazioni. Le scritture passano dalle funzioni del database
 * (`request_connection`, `respond_connection`), la lettura da `my_connections()`.
 */
export const CONNECTIONS_KEY = ["connections"] as const;

const RESULTS: readonly RequestResult[] = ["sent", "self", "invalid", "limit", "blocked", "friends"];

export async function fetchConnections(): Promise<Connection[]> {
  const { data, error } = await getSupabase().rpc("my_connections");
  if (error) throw new Error(error.message);
  return (data ?? []) as Connection[];
}

/** Amicizie e richieste. Si aggiornano al ritorno in primo piano, come il resto. */
export function useConnections() {
  const { session } = useAuth();
  return useQuery({ queryKey: CONNECTIONS_KEY, queryFn: fetchConnections, enabled: !!session, staleTime: 30_000 });
}

export async function requestFriend(email: string): Promise<RequestResult> {
  const { data, error } = await getSupabase().rpc("request_connection", { p_email: email });
  if (error) throw new Error(error.message);
  const result = RESULTS.find((r) => r === data);
  await queryClient.invalidateQueries({ queryKey: CONNECTIONS_KEY });
  return result ?? "sent";
}

export async function respondConnection(id: string, answer: ConnectionAnswer): Promise<void> {
  const { error } = await getSupabase().rpc("respond_connection", { p_id: id, p_answer: answer });
  await queryClient.invalidateQueries({ queryKey: CONNECTIONS_KEY });
  if (error) throw new Error(error.message);
}

"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/components/auth/auth-provider";
import { getSupabase } from "../supabase/client";
import { normalizeSettings, type AssistantSettings } from "./settings";
import type { ChatMessage } from "./prompt";
import { parseProposals, type Proposal } from "./proposals";

/** Errore dell'assistente, con un codice da tradurre con `assistantErrorMessage`. */
export type AssistantErrorCode = "not_enabled" | "no_key" | "invalid_key" | "no_models" | "rate_limited" | "upstream" | "network";

export class AssistantError extends Error {
  constructor(readonly code: AssistantErrorCode) {
    super(code);
  }
}

const KNOWN: AssistantErrorCode[] = ["not_enabled", "no_key", "invalid_key", "no_models", "rate_limited", "upstream"];

export function assistantErrorMessage(code: AssistantErrorCode): string {
  switch (code) {
    case "not_enabled":
      return "L'assistente è spento: accendilo in Impostazioni › Assistente.";
    case "no_key":
      return "Manca la chiave API: collegala in Impostazioni › Assistente.";
    case "invalid_key":
      return "OpenAI non accetta questa chiave. Controllala e riprova.";
    case "no_models":
      return "Con questa chiave non risulta nessun modello per conversare.";
    case "rate_limited":
      return "OpenAI ha raggiunto un limite di richieste o di credito. Riprova più tardi.";
    case "upstream":
      return "Qualcosa non ha funzionato dalla parte di OpenAI. Riprova tra poco.";
    case "network":
      return "Non riesco a raggiungere il server. Controlla la connessione e riprova.";
  }
}

async function call<T extends Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().functions.invoke<T & { error?: string }>("assistant-chat", { body });
  if (error || !data) throw new AssistantError("network");
  if (data.error) throw new AssistantError(KNOWN.includes(data.error as AssistantErrorCode) ? (data.error as AssistantErrorCode) : "upstream");
  return data;
}

/** La chiave è provata chiamando OpenAI e custodita in Vault: dal client non si rilegge più. */
export async function saveApiKey(key: string): Promise<{ key_hint: string; model: string }> {
  const r = await call<{ key_hint: string; model: string }>({ action: "save_key", key });
  return { key_hint: r.key_hint, model: r.model };
}

export async function removeApiKey(): Promise<void> {
  await call({ action: "remove_key" });
}

export async function listChatModels(): Promise<string[]> {
  const r = await call<{ models: { id: string }[] }>({ action: "models" });
  return r.models.map((m) => m.id);
}

export async function sendChat(messages: ChatMessage[]): Promise<{ text: string; proposals: Proposal[] }> {
  const r = await call<{ text: string; proposals?: unknown }>({ action: "chat", messages });
  return { text: r.text, proposals: parseProposals(r.proposals) };
}

const KEY = ["assistant-settings"] as const;

async function fetchSettings(): Promise<AssistantSettings> {
  const { data, error } = await getSupabase().from("assistant_settings").select("*").maybeSingle();
  if (error) throw error;
  return normalizeSettings(data);
}

export function useAssistantSettings() {
  const { session } = useAuth();
  const owner = session?.user.id ?? null;
  return useQuery({ queryKey: [...KEY, owner], queryFn: fetchSettings, enabled: !!owner, staleTime: 60_000 });
}

/** Salva un cambio alle impostazioni (la riga nasce al primo salvataggio) e aggiorna subito la schermata. */
export function useSaveAssistantSettings() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const owner = session?.user.id ?? null;
  return async function save(patch: Partial<AssistantSettings>): Promise<void> {
    // La chiave e il suo suffisso passano solo dal server.
    const { key_hint: _hint, ...row } = patch;
    void _hint;
    const { error } = await getSupabase()
      .from("assistant_settings")
      .upsert({ ...row, owner_id: owner }, { onConflict: "owner_id" });
    if (error) throw error;
    await qc.invalidateQueries({ queryKey: KEY });
  };
}

export function invalidateAssistantSettings(qc: ReturnType<typeof useQueryClient>) {
  return qc.invalidateQueries({ queryKey: KEY });
}

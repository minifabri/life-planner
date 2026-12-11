"use client";

import { useState } from "react";
import { useToast } from "@/components/ui/toast";
import { addMovie, removeMovie } from "@/lib/data/movies";
import { fetchMovieInfo } from "@/lib/data/tmdb";
import { findDuplicate, type MovieDraft } from "@/lib/movies/movies";
import type { Movie } from "@/lib/supabase/types";

/**
 * Aggiunge un film ai «da vedere» di una lista (D78), con durata e generi dalla scheda di TMDB se si riesce, e Annulla.
 * Lo usano «Aggiungi un film» e «Suggeriscimi un film». `add` dice se il film è in lista (anche se c'era già: allora lo avvisa).
 */
export function useAddMovie(listId: string, movies: Movie[]) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(draft: MovieDraft): Promise<boolean> {
    const dup = findDuplicate(movies, listId, draft);
    if (dup) {
      toast({ message: dup.status === "watched" ? `«${dup.title}» l’hai già visto.` : `«${dup.title}» è già in lista.` });
      return false;
    }
    setBusy(true);
    setError(null);
    let full = draft;
    if (draft.tmdb_id !== null) {
      // Durata, generi e trama arrivano dalla scheda; se non si riesce, si aggiunge con ciò che c'è.
      try {
        const info = await fetchMovieInfo(draft.tmdb_id);
        if (info) full = info.draft;
      } catch {
        // Si aggiunge comunque.
      }
    }
    try {
      const id = await addMovie(full, listId);
      toast({
        message: `«${full.title}» è in lista`,
        actionLabel: "Annulla",
        onAction: () => void removeMovie({ ...full, id, list_id: listId, status: "to_watch", cinema: false, cinema_until: null, cinema_estimate: false, release_date: full.release_date ?? null, watched_at: null, rating: null, liked: [], event_id: null, created_at: "", updated_at: "" }).catch(() => {}),
      });
      return true;
    } catch {
      setError("Non aggiunto. Riprova.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { add, busy, error, setError };
}

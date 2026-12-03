"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MOVIES_KEY, fetchEveningEvents, fetchMovies, subscribeToMovies } from "./movies";

export function useMovies() {
  const qc = useQueryClient();
  useEffect(() => subscribeToMovies(() => void qc.invalidateQueries({ queryKey: MOVIES_KEY })), [qc]);
  return useQuery({ queryKey: MOVIES_KEY, queryFn: fetchMovies });
}

/** Gli eventi collegati ai film (Serata film), per le domande in Oggi. */
export function useEveningEvents(ids: string[]) {
  return useQuery({ queryKey: ["movie-events", ids], queryFn: () => fetchEveningEvents(ids), enabled: ids.length > 0 });
}

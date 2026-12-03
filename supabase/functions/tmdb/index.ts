// Edge Function: porta di accesso a TMDB per la sezione Film (technical-design.md, 9.10, D78).
// Autenticazione: il token dell'utente. Il token di TMDB sta in Vault (segreto `tmdb`, letto da `tmdb_get_token`,
// solo service role) e non arriva mai al client. Verso TMDB partono solo richieste di lettura, mai con dati
// personali: il client manda un testo da cercare o numeri di film.
//
// Azioni (POST, JSON):
//   { action: "search", query }              → { results: SearchResult[] }
//   { action: "details", id }                → { movie: Details, providers: Providers, in_theaters: boolean }
//   { action: "suggest", seeds?, exclude? }  → { results: SearchResult[], from: "recommendations" | "trending" }
//   { action: "discover", genres?, maxMinutes?, yearFrom?, yearTo?, streaming?, seeds?, exclude?, page? }
//                                            → { results: (SearchResult & { genre_ids, rating, because })[] }   (D79)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const API = "https://api.themoviedb.org/3";
const LANGUAGE = "it-IT";
const REGION = "IT";
const TIMEOUT_MS = 10_000;
const MAX_QUERY = 100;
const MAX_RESULTS = 12;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Raw = Record<string, unknown>;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "metodo non consentito" }, 405);

  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const { data: auth } = await db.auth.getUser(token);
  if (!auth?.user?.id) return json({ error: "non autorizzato" }, 401);

  let input: Raw;
  try {
    input = await req.json();
  } catch {
    return json({ error: "richiesta non valida" }, 400);
  }

  const { data: secret } = await db.rpc("tmdb_get_token");
  const key = typeof secret === "string" ? secret.trim() : "";
  if (!key) return json({ error: "not_configured" });

  try {
    switch (input.action) {
      case "search": {
        const query = String(input.query ?? "").trim().slice(0, MAX_QUERY);
        if (query.length < 2) return json({ results: [] });
        const data = await tmdb(key, "/search/movie", { query, include_adult: "false", page: "1" });
        return json({ results: results(data).slice(0, MAX_RESULTS) });
      }
      case "details": {
        const id = movieId(input.id);
        if (id === null) return json({ error: "richiesta non valida" }, 400);
        const data = await tmdb(key, `/movie/${id}`, { append_to_response: "watch/providers" });
        return json({ movie: details(data), providers: providers(data), in_theaters: await inTheaters(key, id, data) });
      }
      case "suggest": {
        const seeds = ids(input.seeds).slice(0, 3);
        const exclude = new Set(ids(input.exclude));
        for (const s of seeds) exclude.add(s);
        let from: "recommendations" | "trending" = "recommendations";
        let found: Raw[] = [];
        if (seeds.length > 0) {
          const lists = await Promise.all(seeds.map((s) => tmdb(key, `/movie/${s}/recommendations`, { page: "1" }).catch(() => null)));
          found = interleave(lists.map((l) => (l ? results(l) : [])));
        }
        if (found.length === 0) {
          from = "trending";
          found = results(await tmdb(key, "/trending/movie/week", {}));
        }
        const seen = new Set<unknown>();
        const out = found.filter((r) => !exclude.has(r.id as number) && !seen.has(r.id) && seen.add(r.id)).slice(0, MAX_RESULTS);
        return json({ results: out, from });
      }
      case "discover": {
        const genres = ints(input.genres, 1, 99_999, 10);
        const maxMinutes = int(input.maxMinutes, 30, 600);
        const yearFrom = int(input.yearFrom, 1870, 2200);
        const yearTo = int(input.yearTo, 1870, 2200);
        const seeds = ids(input.seeds).slice(0, 3);
        const exclude = new Set(ids(input.exclude));
        const page = int(input.page, 1, 5) ?? 1;
        // Film con un seguito di pubblico e un voto discreto, per non proporre sconosciuti o titoli scadenti.
        const params: Record<string, string> = { sort_by: "popularity.desc", include_adult: "false", "vote_count.gte": "300", "vote_average.gte": "6.3", page: String(page) };
        if (genres.length > 0) params.with_genres = genres.join("|");
        if (maxMinutes !== null) params["with_runtime.lte"] = String(maxMinutes);
        if (yearFrom !== null) params["primary_release_date.gte"] = `${yearFrom}-01-01`;
        if (yearTo !== null) params["primary_release_date.lte"] = `${yearTo}-12-31`;
        if (input.streaming === true) {
          params.watch_region = REGION;
          params.with_watch_monetization_types = "flatrate";
        }
        const [found, recs] = await Promise.all([
          tmdb(key, "/discover/movie", params),
          Promise.all(seeds.map((s) => tmdb(key, `/movie/${s}/recommendations`, { page: String(page) }).catch(() => null))),
        ]);
        const fromRecs = recs.flatMap((l, i) => (l ? suggestions(l, seeds[i]) : [])).filter((r) => {
          // I consigli non dicono durata né piattaforma (per questo il client non li chiede con quei filtri): qui si controllano genere ed epoca.
          const g = r.genre_ids as number[];
          const y = r.year as number | null;
          return (genres.length === 0 || g.some((x) => genres.includes(x))) && (yearFrom === null || (y !== null && y >= yearFrom)) && (yearTo === null || (y !== null && y <= yearTo)) && (r.rating as number | null) !== null && (r.rating as number) >= 6;
        });
        const seen = new Set<unknown>();
        const out = [...fromRecs, ...suggestions(found, null)].filter((r) => !exclude.has(r.id as number) && !seeds.includes(r.id as number) && !seen.has(r.id) && seen.add(r.id)).slice(0, 30);
        return json({ results: out });
      }
      default:
        return json({ error: "richiesta non valida" }, 400);
    }
  } catch (e) {
    // Mai il token né il contenuto della risposta nel messaggio.
    return json({ error: e instanceof Error && e.message === "tmdb_auth" ? "not_configured" : "tmdb_unavailable" }, 200);
  }
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

async function tmdb(key: string, path: string, params: Record<string, string>): Promise<Raw> {
  const url = new URL(API + path);
  url.searchParams.set("language", LANGUAGE);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 401) throw new Error("tmdb_auth");
  if (!res.ok) throw new Error("tmdb_error");
  return (await res.json()) as Raw;
}

function movieId(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value < 1e9 ? value : null;
}

function ids(value: unknown): number[] {
  return Array.isArray(value) ? value.map(movieId).filter((n): n is number => n !== null).slice(0, 500) : [];
}

const POSTER = /^\/[A-Za-z0-9._-]+$/;
const poster = (v: unknown) => (typeof v === "string" && POSTER.test(v) ? v : null);
const yearOf = (v: unknown) => {
  const y = typeof v === "string" && /^\d{4}/.test(v) ? Number(v.slice(0, 4)) : null;
  return y !== null && y >= 1870 && y <= 2200 ? y : null;
};
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

function results(data: Raw): Raw[] {
  const rows = Array.isArray(data.results) ? (data.results as Raw[]) : [];
  return rows
    .filter((r) => movieId(r.id) !== null && text(r.title, 200))
    .map((r) => ({
      id: r.id,
      title: text(r.title, 200),
      original_title: text(r.original_title, 200),
      year: yearOf(r.release_date),
      poster_path: poster(r.poster_path),
      overview: text(r.overview, 400),
    }));
}

function int(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function ints(value: unknown, min: number, max: number, limit: number): number[] {
  return Array.isArray(value) ? value.map((v) => int(v, min, max)).filter((n): n is number => n !== null).slice(0, limit) : [];
}

/** Come `results`, con generi e voto per ordinare i suggerimenti; `because` è il film visto da cui viene il consiglio. */
function suggestions(data: Raw, because: number | null): Raw[] {
  const rows = Array.isArray(data.results) ? (data.results as Raw[]) : [];
  return results(data).map((r) => {
    const raw = rows.find((x) => x.id === r.id) as Raw;
    const rating = typeof raw.vote_average === "number" && raw.vote_average >= 0 && raw.vote_average <= 10 ? Math.round(raw.vote_average * 10) / 10 : null;
    return { ...r, genre_ids: ints(raw.genre_ids, 1, 99_999, 10), rating, because };
  });
}

/** Un elemento per lista a turno, così i suggerimenti non vengono tutti dallo stesso film. */
function interleave(lists: Raw[][]): Raw[] {
  const out: Raw[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

function details(d: Raw): Raw {
  const genres = Array.isArray(d.genres) ? (d.genres as Raw[]).map((g) => text(g.name, 40)).filter((g): g is string => g !== null) : [];
  const runtime = typeof d.runtime === "number" && d.runtime >= 1 && d.runtime <= 1000 ? Math.round(d.runtime) : null;
  return {
    tmdb_id: d.id,
    title: text(d.title, 200),
    original_title: text(d.original_title, 200),
    year: yearOf(d.release_date),
    poster_path: poster(d.poster_path),
    overview: text(d.overview, 3000),
    runtime_min: runtime,
    genres: genres.slice(0, 6),
    release_date: typeof d.release_date === "string" ? d.release_date : null,
  };
}

type Provider = { name: string; logo_path: string | null };

/** Le piattaforme in Italia: in abbonamento, a noleggio, da acquistare. */
function providers(d: Raw): Raw {
  const all = ((d["watch/providers"] as Raw | undefined)?.results as Record<string, Raw> | undefined) ?? {};
  const it = all[REGION] ?? {};
  const list = (k: string): Provider[] =>
    (Array.isArray(it[k]) ? (it[k] as Raw[]) : [])
      .map((p) => ({ name: text(p.provider_name, 60) ?? "", logo_path: poster(p.logo_path) }))
      .filter((p) => p.name !== "")
      .slice(0, 8);
  return { flatrate: list("flatrate"), rent: list("rent"), buy: list("buy"), link: typeof it.link === "string" && it.link.startsWith("https://www.themoviedb.org/") ? it.link : null };
}

/** «Al cinema ora»: solo per uscite recenti si controlla l'elenco dei film in sala in Italia. */
async function inTheaters(key: string, id: number, d: Raw): Promise<boolean> {
  const date = typeof d.release_date === "string" ? Date.parse(d.release_date) : NaN;
  if (Number.isNaN(date)) return false;
  const age = Date.now() - date;
  if (age < -30 * 86_400_000 || age > 100 * 86_400_000) return false;
  const pages = await Promise.all([1, 2, 3].map((p) => tmdb(key, "/movie/now_playing", { region: REGION, page: String(p) }).catch(() => null)));
  return pages.some((p) => Array.isArray(p?.results) && (p!.results as Raw[]).some((r) => r.id === id));
}

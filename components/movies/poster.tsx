import { Icon } from "@/components/ui/icon";
import { posterUrl } from "@/lib/movies/movies";

/** La locandina da TMDB, o un segnaposto con l'icona del film se manca o non si carica. */
export function Poster({
  path,
  width = 46,
  ratio = 1.5,
  fetchWidth = 154,
}: {
  path: string | null | undefined;
  width?: number;
  ratio?: number;
  fetchWidth?: 92 | 154 | 185 | 342 | 500;
}) {
  const url = posterUrl(path, fetchWidth);
  const height = Math.round(width * ratio);
  return (
    <span
      aria-hidden="true"
      style={{ width, height }}
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-2 text-text-3"
    >
      <Icon name="film" size={Math.max(16, Math.round(width / 3))} />
      {url ? (
        // Immagine esterna e già ridimensionata da TMDB: niente ottimizzazione di Next.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="absolute inset-0 size-full object-cover"
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      ) : null}
    </span>
  );
}

import { useEffect, useState } from 'react';
import { MAP_PACK_MANIFEST, PACK_TO_PAGES } from '../data/mapPackManifest';

const urlCache = new Map<number, string>();
const inFlightPacks = new Map<string, Promise<void>>();

async function loadPack(packUrl: string): Promise<void> {
  const existing = inFlightPacks.get(packUrl);
  if (existing) return existing;

  const task = (async () => {
    const res = await fetch(packUrl);
    if (!res.ok) {
      throw new Error(`Falha ao carregar pacote de mapas (${res.status})`);
    }
    const buffer = await res.arrayBuffer();
    const pages = PACK_TO_PAGES[packUrl] ?? [];
    for (const pageNum of pages) {
      if (urlCache.has(pageNum)) continue;
      const slice = MAP_PACK_MANIFEST[pageNum];
      if (!slice) continue;
      const blob = new Blob([buffer.slice(slice.start, slice.end)], { type: 'image/jpeg' });
      urlCache.set(pageNum, URL.createObjectURL(blob));
    }
  })().finally(() => {
    inFlightPacks.delete(packUrl);
  });

  inFlightPacks.set(packUrl, task);
  return task;
}

export async function getMapImageUrl(pageNumber: number): Promise<string> {
  const cached = urlCache.get(pageNumber);
  if (cached) return cached;

  const slice = MAP_PACK_MANIFEST[pageNumber];
  if (!slice) {
    throw new Error(`Página ${pageNumber} não encontrada no índice de mapas.`);
  }

  await loadPack(slice.packUrl);
  const resolved = urlCache.get(pageNumber);
  if (!resolved) {
    throw new Error(`Imagem da página ${pageNumber} indisponível após carregamento.`);
  }
  return resolved;
}

export async function downloadPackedMapJpg(pageNumber: number, filename: string): Promise<void> {
  const url = await getMapImageUrl(pageNumber);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function useMapImageUrl(
  pageNumber: number | null,
  enabled = true
): { src: string | null; loading: boolean; error: boolean } {
  const [src, setSrc] = useState<string | null>(() =>
    pageNumber !== null ? (urlCache.get(pageNumber) ?? null) : null
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<boolean>(false);

  useEffect(() => {
    if (pageNumber === null || !enabled) {
      if (pageNumber === null) setSrc(null);
      return;
    }

    const cached = urlCache.get(pageNumber);
    if (cached) {
      setSrc(cached);
      setLoading(false);
      setError(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(false);

    getMapImageUrl(pageNumber)
      .then((url) => {
        if (!cancelled) {
          setSrc(url);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pageNumber, enabled]);

  return { src, loading, error };
}

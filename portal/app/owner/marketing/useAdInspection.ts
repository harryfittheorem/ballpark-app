'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AdCreativeSummary } from '@/lib/marketing/types';

export const PREVIEW_OPTIONS = [
  { id: 'feed', label: 'Feed' },
  { id: 'instagram_feed', label: 'Instagram Feed' },
  { id: 'reels', label: 'Reels' },
  { id: 'stories', label: 'Stories' },
] as const;
export type PreviewPlacementId = (typeof PREVIEW_OPTIONS)[number]['id'];

const INITIAL = {
  ad: null as AdCreativeSummary | null,
  mode: 'saved' as 'saved' | 'live',
  placement: 'feed' as PreviewPlacementId,
  src: null as string | null,
  error: null as string | null,
  loading: false,
};

/** Opening saved details is entirely local. Only explicit live-preview actions
 * may call the preview route; obsolete requests cannot replace a new selection. */
export function useAdInspection(locationId: string, preview: boolean) {
  const [state, setState] = useState(INITIAL);
  const request = useRef({ id: 0, controller: null as AbortController | null });
  const cancel = useCallback(() => {
    request.current.id++;
    request.current.controller?.abort();
    request.current.controller = null;
  }, []);
  const close = useCallback(() => { cancel(); setState(INITIAL); }, [cancel]);
  useEffect(() => { close(); return cancel; }, [locationId, preview, close, cancel]);

  const open = useCallback((ad: AdCreativeSummary) => {
    cancel();
    setState({ ...INITIAL, ad });
  }, [cancel]);
  const saved = useCallback(() => {
    cancel();
    setState(previous => ({ ...previous, mode: 'saved', loading: false, src: null, error: null }));
  }, [cancel]);
  const live = useCallback((placement: PreviewPlacementId = 'feed') => {
    if (!state.ad) return;
    if (state.mode === 'live' && state.placement === placement && (state.loading || state.src)) return;
    cancel();
    const id = request.current.id;
    const controller = new AbortController();
    request.current.controller = controller;
    setState(previous => ({ ...previous, mode: 'live', placement, src: null, error: null, loading: true }));
    const params = new URLSearchParams({ ad: state.ad.id, placement });
    if (locationId) params.set('location', locationId);
    if (preview) params.set('preview', '1');
    void fetch(`/api/owner/marketing/meta/preview?${params}`, { signal: controller.signal })
      .then(async response => {
        const body = await response.json() as { src?: string | null; error?: string };
        if (!response.ok) throw new Error(body.error || 'Live preview could not be loaded.');
        if (controller.signal.aborted || request.current.id !== id) return;
        setState(previous => ({ ...previous, src: typeof body.src === 'string' ? body.src : null, loading: false }));
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || request.current.id !== id) return;
        setState(previous => ({
          ...previous, loading: false, error: cause instanceof Error ? cause.message : 'Live preview could not be loaded.',
        }));
      });
  }, [state.ad, state.mode, state.placement, state.loading, state.src, locationId, preview, cancel]);
  return { ...state, open, close, saved, live };
}

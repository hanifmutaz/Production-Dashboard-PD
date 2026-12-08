import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CellTip } from '../types';

/**
 * Tooltip alasan "kenapa tidak jalan" untuk sel tabel. Gelembung diposisikan manual (fixed) di atas/bawah sel,
 * disembunyikan bila sel keluar dari area scroll matriks, dan ditutup dengan Escape.
 */
export function useCellTooltip() {
  const [tip, setTip] = useState<CellTip | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!tip || !tipRef.current) return;
    const bubble = tipRef.current;
    const anchor = tip.anchor;
    const gap = 6;
    const edge = 10;
    const reposition = (): void => {
      if (!anchor.isConnected || !bubble.isConnected) return;
      const a = anchor.getBoundingClientRect();
      const scroller = anchor.closest('.matrix-scroll');
      const visibleRect = scroller?.getBoundingClientRect();
      if (
        visibleRect &&
        (a.bottom < visibleRect.top || a.top > visibleRect.bottom || a.right < visibleRect.left || a.left > visibleRect.right)
      ) {
        bubble.style.visibility = 'hidden';
        return;
      }
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      if (a.bottom < 0 || a.top > vh || a.right < 0 || a.left > vw) {
        bubble.style.visibility = 'hidden';
        return;
      }
      const w = bubble.offsetWidth;
      const h = bubble.offsetHeight;
      const above = a.top - edge;
      const below = vh - a.bottom - edge;
      const side = above >= h + gap || above >= below ? 'top' : 'bottom';
      // Keep the bubble centered over its own cell, not the entire matrix.
      const x = Math.max(edge, Math.min(a.left + a.width / 2 - w / 2, vw - w - edge));
      const naturalY = side === 'top' ? a.top - h - gap : a.bottom + gap;
      const y = Math.max(edge, Math.min(naturalY, vh - h - edge));
      bubble.style.left = `${x}px`;
      bubble.style.top = `${y}px`;
      bubble.style.visibility = 'visible';
      bubble.dataset.side = side;
      bubble.style.setProperty('--tip-arrow-x', `${Math.max(12, Math.min(w - 12, a.left + a.width / 2 - x))}px`);
    };
    reposition();
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reposition) : null;
    observer?.observe(bubble);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
      observer?.disconnect();
    };
  }, [tip]);

  useEffect(() => {
    const dismiss = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setTip(null);
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, []);

  return { tip, setTip, tipRef };
}

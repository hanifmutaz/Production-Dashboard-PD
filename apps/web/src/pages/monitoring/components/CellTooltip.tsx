import type { RefObject } from 'react';
import type { CellTip } from '../types';

/** Gelembung alasan di atas sel matriks; posisinya diatur oleh `useCellTooltip`. */
export function CellTooltip({ tip, tipRef }: { readonly tip: CellTip | null; readonly tipRef: RefObject<HTMLDivElement | null> }) {
  if (!tip) return null;
  return (
    <div className="cell-tip" ref={tipRef} id="monitoring-cell-tip" role="tooltip">
      <b>{tip.title}</b>
      {tip.body ? <span>{tip.body}</span> : null}
      <small>{tip.foot}</small>
    </div>
  );
}

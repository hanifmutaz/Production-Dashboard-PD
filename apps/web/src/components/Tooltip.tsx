import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './ui-tokens.css';

/** Lightweight accessible informational tooltip; no extra dependencies. */
export function Tooltip({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (!open || !anchor.current || !bubble.current) return;
    const a = anchor.current;
    const b = bubble.current;
    const place = () => {
      const rect = a.getBoundingClientRect();
      const w = b.offsetWidth, h = b.offsetHeight, gap = 6, edge = 10;
      const below = rect.top < h + gap + edge && window.innerHeight - rect.bottom >= h + gap + edge;
      const x = Math.max(edge, Math.min(rect.left + rect.width / 2 - w / 2, document.documentElement.clientWidth - w - edge));
      const y = Math.max(edge, Math.min(below ? rect.bottom + gap : rect.top - h - gap, window.innerHeight - h - edge));
      b.style.left = `${x}px`; b.style.top = `${y}px`;
      b.dataset.side = below ? 'bottom' : 'top';
      b.style.setProperty('--ui-tip-arrow', `${Math.max(12, Math.min(w - 12, rect.left + rect.width / 2 - x))}px`);
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [open]);
  return <span className="ui-tooltip-anchor" ref={anchor}
    onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
    onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
    onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
    <span tabIndex={0} aria-describedby={open ? id : undefined} className="ui-tooltip-trigger">{children}</span>
    {open && <span className="ui-tooltip-bubble" ref={bubble} id={id} role="tooltip">{label}</span>}
  </span>;
}

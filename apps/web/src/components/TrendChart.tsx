// Grafik batang harian responsif dengan tooltip custom (hover, sentuh, dan keyboard).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { FloatTip } from './Tip';

export interface TrendPoint {
  readonly key: string;
  readonly label: string;
  readonly value: number;
}

interface Anchor {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

const STEPS = [1, 2, 2.5, 5, 10] as const;

/** Skala "bulat" agar sumbu Y tidak berhenti di angka aneh (mis. 0 – 1 saat semua nilai nol). */
export function niceScale(max: number, ticks = 4): { readonly top: number; readonly step: number } {
  if (!(max > 0)) return { top: 1, step: 1 / ticks };
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (STEPS.find((s) => norm <= s) ?? 10) * mag;
  return { top: step * ticks, step };
}

/** 1.250.000 → "1,3 jt"; dipakai hanya untuk label sumbu agar tidak melebar. */
export function compactNumber(v: number): string {
  const a = Math.abs(v);
  const n = (x: number): string => x.toLocaleString('id-ID', { maximumFractionDigits: 1 });
  if (a >= 1e9) return `${n(v / 1e9)} M`;
  if (a >= 1e6) return `${n(v / 1e6)} jt`;
  if (a >= 1e4) return `${n(v / 1e3)} rb`;
  return v.toLocaleString('id-ID', { maximumFractionDigits: 0 });
}

export function TrendChart({
  points,
  formatTick,
  label,
  renderTip,
  describe,
  emptyHint,
}: {
  readonly points: readonly TrendPoint[];
  readonly formatTick: (v: number) => string;
  readonly label: string;
  readonly renderTip: (i: number) => ReactNode;
  readonly describe: (i: number) => string;
  readonly emptyHint?: string | undefined;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const read = (): void => setWidth(Math.floor(el.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = points.length;
  const max = useMemo(() => points.reduce((m, p) => (p.value > m ? p.value : m), 0), [points]);
  const { top: topValue } = useMemo(() => niceScale(max), [max]);
  const empty = max <= 0;

  const H = width > 0 && width < 520 ? 208 : 248;
  const ticks = [0, 1, 2, 3, 4].map((t) => t * (topValue / 4));
  const labelW = empty ? 8 : Math.max(...ticks.map((t) => formatTick(t).length)) * 6.4 + 12;
  const left = Math.ceil(labelW);
  const right = 8;
  const topPad = 12;
  const bottomPad = 26;
  const innerW = Math.max(1, width - left - right);
  const innerH = H - topPad - bottomPad;
  const band = innerW / Math.max(1, n);
  const barW = Math.max(1.5, Math.min(band * 0.66, 30));
  const cx = (i: number): number => left + band * (i + 0.5);
  const yOf = (v: number): number => topPad + innerH * (1 - v / topValue);
  const every = Math.max(1, Math.ceil(56 / band));

  const select = (i: number | null): void => {
    if (i === null || !svg.current) {
      setSel(null);
      setAnchor(null);
      return;
    }
    const r = svg.current.getBoundingClientRect();
    const p = points[i];
    const topY = p && max > 0 ? Math.min(yOf(p.value), topPad + innerH - 2) : topPad + innerH - 2;
    setSel(i);
    setAnchor({ left: r.left + cx(i) - barW / 2, right: r.left + cx(i) + barW / 2, top: r.top + topY, bottom: r.top + topPad + innerH });
  };

  const indexAt = (e: PointerEvent<SVGSVGElement>): number | null => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left - left;
    if (x < 0 || x > innerW || n === 0) return null;
    return Math.min(n - 1, Math.floor(x / band));
  };

  // Tooltip memakai koordinat layar: sembunyikan saat halaman digulir atau ukuran berubah.
  useEffect(() => {
    if (sel === null) return;
    const off = (): void => select(null);
    window.addEventListener('scroll', off, true);
    window.addEventListener('resize', off);
    return () => {
      window.removeEventListener('scroll', off, true);
      window.removeEventListener('resize', off);
    };
  }, [sel === null]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (n === 0) return;
    const at = sel ?? -1;
    if (e.key === 'ArrowRight') select(Math.min(n - 1, at + 1));
    else if (e.key === 'ArrowLeft') select(Math.max(0, at < 0 ? n - 1 : at - 1));
    else if (e.key === 'Home') select(0);
    else if (e.key === 'End') select(n - 1);
    else if (e.key === 'Escape') select(null);
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={wrap}
      className="trend-chart"
      tabIndex={0}
      role="group"
      aria-label={`${label}. Gunakan panah kiri dan kanan untuk memilih tanggal.`}
      onKeyDown={onKey}
      onFocus={(e) => {
        if (e.currentTarget === e.target && e.target.matches(':focus-visible') && sel === null && n > 0) select(n - 1);
      }}
      onBlur={() => select(null)}
    >
      {width > 0 && (
        <svg
          ref={svg}
          width={width}
          height={H}
          viewBox={`0 0 ${width} ${H}`}
          aria-hidden="true"
          onPointerMove={(e) => select(indexAt(e))}
          onPointerDown={(e) => select(indexAt(e))}
          onPointerLeave={() => select(null)}
        >
          {ticks.map((t, k) => {
            const y = yOf(t);
            return (
              <g key={k}>
                <line className={k === 0 ? 'tc-base' : 'tc-grid'} x1={left} x2={width - right} y1={y} y2={y} />
                {!empty && (
                  <text className="tc-tick" x={left - 8} y={y + 4} textAnchor="end">
                    {formatTick(t)}
                  </text>
                )}
              </g>
            );
          })}
          {sel !== null && <rect className="tc-hover" x={left + band * sel} y={topPad} width={band} height={innerH} rx={6} />}
          {!empty &&
            points.map((p, i) => {
              if (p.value <= 0) return null;
              const h = Math.max(2, innerH - (yOf(p.value) - topPad));
              return (
                <rect
                  key={p.key}
                  className={`tc-bar${sel === i ? ' on' : ''}`}
                  x={cx(i) - barW / 2}
                  y={topPad + innerH - h}
                  width={barW}
                  height={h}
                  rx={Math.min(3, barW / 2)}
                />
              );
            })}
          {points.map((p, i) =>
            i % every === 0 ? (
              <text key={p.key} className={`tc-x${sel === i ? ' on' : ''}`} x={cx(i)} y={H - 7} textAnchor="middle">
                {p.label}
              </text>
            ) : null,
          )}
          {empty && (
            <text className="tc-empty" x={left + innerW / 2} y={topPad + innerH / 2} textAnchor="middle">
              {emptyHint ?? 'Belum ada nilai untuk ditampilkan'}
            </text>
          )}
        </svg>
      )}
      <FloatTip anchor={sel !== null ? anchor : null}>{sel !== null ? renderTip(sel) : null}</FloatTip>
      <div className="sr" role="status">
        {sel !== null ? describe(sel) : ''}
      </div>
    </div>
  );
}

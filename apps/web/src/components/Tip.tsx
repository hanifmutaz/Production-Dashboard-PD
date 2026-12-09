import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './ui-tokens.css';

/**
 * Sistem tooltip tunggal dashboard.
 *
 * - Tulis `data-tip="teks"` pada elemen apa pun (baris baru `\n` = judul + rincian).
 * - `<TipLayer />` dipasang sekali di root: satu bubble global lewat event delegation, jadi tidak ada
 *   komponen/state per elemen. Atribut `title` bawaan browser yang masih tersisa otomatis dialihkan ke
 *   `data-tip` saat disorot, sehingga tooltip bawaan browser tidak pernah muncul.
 * - `<FloatTip />` dipakai grafik untuk tooltip berisi konten bebas dengan gaya yang sama.
 */

const TIP_SELECTOR = '[data-tip]:not([data-tip=""]),[title]:not([title=""])';
const SHOW_DELAY = 140;
const GAP = 10;
const EDGE = 8;

type Rect = { left: number; right: number; top: number; bottom: number };
export type TipSide = 'auto' | 'right' | 'left';

/**
 * Tempatkan bubble relatif terhadap anchor dan tetap di dalam viewport.
 * 'auto' = di atas (di bawah bila tidak muat); 'right'/'left' = di samping, dipakai navigasi sidebar.
 */
export function placeTip(bubble: HTMLElement, a: Rect, prefer: TipSide = 'auto'): void {
  const w = bubble.offsetWidth;
  const h = bubble.offsetHeight;
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  if (prefer !== 'auto') {
    const roomRight = vw - a.right - GAP - EDGE >= w;
    const roomLeft = a.left - GAP - EDGE >= w;
    const right = prefer === 'right' ? roomRight || !roomLeft : !roomLeft && roomRight;
    const cy = (a.top + a.bottom) / 2;
    const y = Math.max(EDGE, Math.min(cy - h / 2, vh - h - EDGE));
    bubble.style.left = `${Math.round(right ? a.right + GAP : a.left - w - GAP)}px`;
    bubble.style.top = `${Math.round(y)}px`;
    bubble.dataset.side = right ? 'right' : 'left';
    bubble.style.setProperty('--ui-arrow-y', `${Math.max(12, Math.min(h - 12, cy - y))}px`);
    bubble.style.visibility = 'visible';
    return;
  }
  const cx = (a.left + a.right) / 2;
  const below = a.top < h + GAP + EDGE && vh - a.bottom >= h + GAP + EDGE;
  const x = Math.max(EDGE, Math.min(cx - w / 2, vw - w - EDGE));
  const y = Math.max(EDGE, Math.min(below ? a.bottom + GAP : a.top - h - GAP, vh - h - EDGE));
  bubble.style.left = `${Math.round(x)}px`;
  bubble.style.top = `${Math.round(y)}px`;
  bubble.dataset.side = below ? 'bottom' : 'top';
  bubble.style.setProperty('--ui-arrow-x', `${Math.max(14, Math.min(w - 14, cx - x))}px`);
  bubble.style.visibility = 'visible';
}

/** Elemen di sidebar (atau yang diberi data-tip-side) mendapat tooltip di samping, bukan di atas. */
function sideOf(el: Element): TipSide {
  const v = el.closest('[data-tip-side]')?.getAttribute('data-tip-side');
  if (v === 'right' || v === 'left') return v;
  return el.closest('.side') ? 'right' : 'auto';
}

function TipText({ text }: { readonly text: string }) {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  if (lines.length <= 1) return <span className="ui-tip-line">{text}</span>;
  const [head, ...rest] = lines;
  return (
    <>
      <strong className="ui-tip-head">{head}</strong>
      {rest.map((l, i) => (
        <span className="ui-tip-line" key={i}>
          {l}
        </span>
      ))}
    </>
  );
}

interface Active {
  readonly el: Element;
  readonly text: string;
}

/** Ambil elemen ber-tooltip terdekat; `title` bawaan dipindah ke data-tip agar browser tidak menampilkannya. */
function resolve(target: EventTarget | null, path?: readonly EventTarget[]): Active | null {
  // Di dalam shadow root (halaman Monitoring) browser meretarget e.target ke elemen host,
  // jadi elemen asli diambil dari composedPath agar data-tip di dalamnya tetap terbaca.
  const origin = path?.find((n): n is Element => n instanceof Element) ?? target;
  if (!(origin instanceof Element)) return null;
  const el = origin.closest(TIP_SELECTOR);
  if (!el) return null;
  const native = el.getAttribute('title');
  if (native) {
    if (!el.getAttribute('data-tip')) el.setAttribute('data-tip', native);
    el.removeAttribute('title');
  }
  const text = el.getAttribute('data-tip') ?? '';
  return text ? { el, text } : null;
}

export function TipLayer() {
  const [active, setActive] = useState<Active | null>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const current = useRef<Element | null>(null);
  const timer = useRef(0);
  const visible = useRef(false);

  useEffect(() => {
    const clearTimer = (): void => window.clearTimeout(timer.current);
    const hide = (): void => {
      clearTimer();
      current.current = null;
      visible.current = false;
      setActive(null);
    };
    const show = (next: Active, delay: number): void => {
      clearTimer();
      current.current = next.el;
      const run = (): void => {
        visible.current = true;
        setActive(next);
      };
      if (delay > 0) timer.current = window.setTimeout(run, delay);
      else run();
    };
    const onOver = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') return;
      const next = resolve(e.target, e.composedPath());
      if (!next) {
        if (current.current) hide();
        return;
      }
      if (next.el === current.current) return;
      show(next, visible.current ? 0 : SHOW_DELAY);
    };
    const onFocus = (e: FocusEvent): void => {
      const t = e.composedPath()[0] ?? e.target;
      if (!(t instanceof Element) || !t.matches(':focus-visible')) return;
      const next = resolve(t, e.composedPath());
      if (next) show(next, 0);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && current.current) hide();
    };
    const onScroll = (): void => {
      if (current.current) hide();
    };
    document.addEventListener('pointerover', onOver, true);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('focusout', hide, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', hide);
    window.addEventListener('resize', hide);
    // Anchor bisa hilang dari DOM (re-render) tanpa pointerout: pastikan bubble tidak yatim.
    const watchdog = window.setInterval(() => {
      if (current.current && !current.current.isConnected) hide();
    }, 400);
    return () => {
      clearTimer();
      window.clearInterval(watchdog);
      document.removeEventListener('pointerover', onOver, true);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('focusout', hide, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', hide);
      window.removeEventListener('resize', hide);
    };
  }, []);

  useLayoutEffect(() => {
    if (!active || !bubble.current) return;
    placeTip(bubble.current, active.el.getBoundingClientRect(), sideOf(active.el));
    const prev = active.el.getAttribute('aria-describedby');
    active.el.setAttribute('aria-describedby', prev ? `${prev} ui-global-tip` : 'ui-global-tip');
    return () => {
      if (prev) active.el.setAttribute('aria-describedby', prev);
      else active.el.removeAttribute('aria-describedby');
    };
  }, [active]);

  if (!active) return null;
  return createPortal(
    <div ref={bubble} id="ui-global-tip" className="ui-tooltip" role="tooltip" style={{ visibility: 'hidden' }}>
      <TipText text={active.text} />
    </div>,
    document.body,
  );
}

/**
 * Tooltip berisi konten bebas yang menempel pada titik/area di layar (koordinat viewport).
 * Dipakai grafik; di-portal ke body supaya tidak terpengaruh transform kartu induk.
 */
export function FloatTip({
  anchor,
  children,
}: {
  readonly anchor: { left: number; right: number; top: number; bottom: number } | null;
  readonly children: ReactNode;
}) {
  const bubble = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (anchor && bubble.current) placeTip(bubble.current, anchor);
  });
  if (!anchor) return null;
  return createPortal(
    <div ref={bubble} className="ui-tooltip ui-tooltip-rich" role="tooltip" style={{ visibility: 'hidden' }}>
      {children}
    </div>,
    document.body,
  );
}

/** Pembungkus kecil agar teks/ikon non-interaktif bisa difokus keyboard dan menampilkan tooltip. */
export function Tip({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <span className="ui-tip-trigger" data-tip={label} tabIndex={0}>
      {children}
    </span>
  );
}

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import './ui-tokens.css';

export const KPI_HELP: Record<string, string> = {
  'Output plan': 'Target jumlah produksi pada periode yang dipilih (pcs).',
  'Output actual': 'Jumlah produksi aktual yang tercatat (pcs).',
  'Pencapaian output': 'Persentase pencapaian output aktual terhadap target produksi.',
  Bekidoritsu: 'Indikator pencapaian produksi dalam persen, mengikuti perhitungan KPI yang digunakan sistem.',
  Shugyo: 'Indikator Shugyo dalam persen. Detail perhitungan mengikuti konfigurasi KPI sistem.',
  Sogo: 'Indikator Sogo dalam persen. Detail perhitungan mengikuti konfigurasi KPI sistem.',
  Kikai: 'Indikator Kikai dalam persen. Detail perhitungan mengikuti konfigurasi KPI sistem.',
  OEE: 'Overall Equipment Effectiveness, indikator efektivitas peralatan.',
  Reject: 'Jumlah produk reject yang tercatat.',
  'Reject ppm': 'Jumlah reject per satu juta unit produksi.',
  'Total stoptime': 'Akumulasi waktu berhenti produksi pada periode terpilih.',
  'Deviasi (Plan − Actual)': 'Selisih target produksi dikurangi hasil aktual, dalam pcs.',
};
function helpFor(label: string): string | null {
  const key = Object.keys(KPI_HELP)
    .sort((a, b) => b.length - a.length)
    .find((k) => label.toLowerCase().includes(k.toLowerCase()));
  return key ? (KPI_HELP[key] ?? null) : null;
}
export function KpiLabel({ label, description }: { label: string; description?: string }) {
  const text = description ?? helpFor(label);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open || !anchor.current || !tip.current) return;
    const a = anchor.current,
      b = tip.current;
    const place = () => {
      const r = a.getBoundingClientRect(),
        w = b.offsetWidth,
        h = b.offsetHeight,
        gap = 6,
        edge = 10;
      const bottom = r.top < h + gap + edge && window.innerHeight - r.bottom >= h + gap + edge;
      const x = Math.max(edge, Math.min(r.left + r.width / 2 - w / 2, document.documentElement.clientWidth - w - edge));
      const y = Math.max(edge, Math.min(bottom ? r.bottom + gap : r.top - h - gap, window.innerHeight - h - edge));
      b.style.left = `${x}px`;
      b.style.top = `${y}px`;
      b.dataset.side = bottom ? 'bottom' : 'top';
      b.style.setProperty('--ui-arrow-x', `${Math.max(12, Math.min(w - 12, r.left + r.width / 2 - x))}px`);
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);
  if (!text) return <>{label}</>;
  return (
    <span className="ui-kpi-info">
      {label}
      <button
        ref={anchor}
        type="button"
        aria-label={`Penjelasan ${label}`}
        aria-describedby={open ? id : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
      >
        ⓘ
      </button>
      {open && (
        <span id={id} ref={tip} role="tooltip" className="ui-tooltip">
          {text}
        </span>
      )}
    </span>
  );
}
export function Skeleton({ rows = 3, label = 'Memuat data…' }: { rows?: number; label?: string }) {
  return (
    <div className="ui-skeleton" role="status" aria-label={label} aria-busy="true">
      <span>{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className="ui-skeleton-line" aria-hidden="true" />
      ))}
    </div>
  );
}
export function EmptyState({
  title = 'Belum ada data',
  description = 'Ubah filter atau pilih periode lain.',
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="ui-empty" role="status">
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}
export function Toast({ message, onClose, error = false }: { message: string; onClose: () => void; error?: boolean }) {
  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(onClose, 4500);
    return () => clearTimeout(t);
  }, [message, onClose]);
  if (!message) return null;
  return (
    <div className="ui-toast" role={error ? 'alert' : 'status'}>
      <span>{message}</span>
      <button type="button" onClick={onClose} aria-label="Tutup notifikasi">
        ×
      </button>
    </div>
  );
}
export function ConfirmDialog({
  open,
  title,
  description,
  onCancel,
  onConfirm,
  confirmLabel = 'Hapus',
}: {
  open: boolean;
  title: string;
  description: string;
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      if (e.key === 'Tab') {
        const dialog = cancel.current?.closest('[role="alertdialog"]');
        const buttons = dialog?.querySelectorAll<HTMLButtonElement>('button');
        if (!buttons?.length) return;
        const first = buttons[0],
          last = buttons[buttons.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [open, onCancel]);
  if (!open) return null;
  return (
    <div className="ui-overlay">
      <div className="ui-dialog" role="alertdialog" aria-modal="true" aria-labelledby="ui-confirm-title" aria-describedby="ui-confirm-desc">
        <h2 id="ui-confirm-title">{title}</h2>
        <p id="ui-confirm-desc">{description}</p>
        <div className="ui-dialog-actions">
          <button ref={cancel} className="ui-action" type="button" onClick={onCancel}>
            Batal
          </button>
          <button className="ui-action" data-danger type="button" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
/** UI-only formatting. Raw data and exports retain original numeric precision. */
export function displayOneDecimal(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number' && Number.isInteger(value)) return new Intl.NumberFormat('id-ID').format(value);
  if (typeof value === 'number')
    return Number.isFinite(value)
      ? new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value)
      : '—';
  if (typeof value === 'string' && /^-?\d+\.\d{2,}$/.test(value)) {
    const n = Number(value);
    if (Number.isFinite(n)) return new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);
  }
  return String(value);
}

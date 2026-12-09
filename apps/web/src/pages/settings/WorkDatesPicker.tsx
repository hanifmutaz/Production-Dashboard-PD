// Popup tanggal kerja satu line untuk satu bulan (Settings → Target Produksi → Target per line).
// Tampilan mengikuti dialog "Kalender Kerja": kotak per tanggal, label "Hari kerja" / "Libur".
import { useEffect, useRef, useState } from 'react';
import { formatDateRanges } from '@v3/shared';
import { MON } from '../../lib/format';

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'] as const;
const pad = (n: number): string => String(n).padStart(2, '0');

type DayType = 'work' | 'holiday' | 'overtime';
const LABELS: Readonly<Record<DayType, string>> = { work: 'Hari kerja', holiday: 'Libur', overtime: 'Lembur' };

interface Props {
  /** Bulan YYYY-MM. */
  readonly period: string;
  readonly dates: readonly string[];
  /** Tanggal kerja menurut kalender kerja lokasi (hari libur sudah dikeluarkan). */
  readonly calendarDates: readonly string[];
  readonly lineCode: string;
  /** Nama lokasi untuk subjudul popup. */
  readonly siteLabel?: string;
  readonly disabled?: boolean;
  /** Dipanggil saat "Simpan tanggal" diklik; perubahan masih draft sampai "Simpan perubahan" di tabel. */
  readonly onChange: (dates: string[]) => void;
  readonly onClose: () => void;
}

export function WorkDatesPicker({ period, dates, calendarDates, lineCode, siteLabel, disabled, onChange, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [local, setLocal] = useState<string[]>(() => [...dates]);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);

  const [year, month] = period.split('-').map(Number) as [number, number];
  const total = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Kolom pertama = Senin.
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const iso = (day: number): string => `${period}-${pad(day)}`;
  const all = Array.from({ length: total }, (_, i) => iso(i + 1));
  const selected = new Set(local);
  const calendarSet = new Set(calendarDates);
  const typeOf = (d: string): DayType => (selected.has(d) ? (calendarSet.has(d) ? 'work' : 'overtime') : 'holiday');
  const toggle = (date: string) => setLocal((old) => (old.includes(date) ? old.filter((d) => d !== date) : [...old, date].sort()));
  const lastWeek = all.slice(-7);
  const changed = local.length !== dates.length || local.some((d) => !dates.includes(d));

  const close = (): void => ref.current?.close();
  const apply = (): void => {
    if (disabled) return;
    onChange([...local].sort());
    close();
  };

  return (
    <dialog className="work-calendar work-dates-dialog" aria-labelledby="work-dates-title" ref={ref} onClose={onClose}>
      <header>
        <div>
          <h2 id="work-dates-title">Tanggal Kerja · {lineCode}</h2>
          <p>
            {siteLabel ? `${siteLabel} · ` : ''}
            {MON[month - 1]} {year}
          </p>
          {!disabled && <p>Klik tanggal libur. Klik lagi untuk menjadikannya hari kerja.</p>}
        </div>
        <button type="button" className="btn" aria-label={`Tutup tanggal kerja ${lineCode}`} onClick={close}>
          Tutup
        </button>
      </header>
      <div className="work-dates-body" role="group" aria-label={`Tanggal kerja ${lineCode}`}>
        <p className="work-dates-total" role="status">
          {local.length} hari kerja · {total - local.length} hari libur
          {local.length ? <span> (tgl {formatDateRanges(local)})</span> : null}
        </p>
        <div className="work-dates-grid">
          {WEEKDAYS.map((w) => (
            <span key={w}>{w}</span>
          ))}
          {Array.from({ length: lead }, (_, i) => (
            <span key={`blank-${i}`} />
          ))}
          {all.map((date, i) => {
            const t = typeOf(date);
            return (
              <button
                key={date}
                type="button"
                className="work-date"
                data-type={t}
                data-work-date={date}
                aria-pressed={t !== 'holiday'}
                aria-label={`${lineCode} tanggal ${i + 1} · ${LABELS[t]}`}
                title={t === 'overtime' ? 'Libur menurut kalender kerja lokasi, tapi line ini tetap jalan' : undefined}
                disabled={disabled}
                onClick={() => toggle(date)}
              >
                <b>{i + 1}</b>
                <small>{LABELS[t]}</small>
              </button>
            );
          })}
        </div>
        {!disabled && (
          <footer>
            <button type="button" className="btn" onClick={() => setLocal([...calendarDates])}>
              Ikuti kalender kerja
            </button>
            <button type="button" className="btn" onClick={() => setLocal([...lastWeek])}>
              7 hari terakhir
            </button>
            <button type="button" className="btn" disabled={!local.length} onClick={() => setLocal([])}>
              Kosongkan
            </button>
            <button type="button" className="btn pri" disabled={!changed} onClick={apply}>
              Simpan tanggal
            </button>
          </footer>
        )}
      </div>
    </dialog>
  );
}

// Pemilih tanggal hari kerja satu line untuk satu bulan (Settings → Target per line).
import { formatDateRanges } from '@v3/shared';

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'] as const;
const pad = (n: number): string => String(n).padStart(2, '0');

interface Props {
  /** Bulan YYYY-MM. */
  readonly period: string;
  readonly dates: readonly string[];
  /** Tanggal kerja menurut kalender kerja lokasi (hari libur sudah dikeluarkan). */
  readonly calendarDates: readonly string[];
  readonly lineCode: string;
  readonly disabled?: boolean;
  readonly onChange: (dates: string[]) => void;
}

export function WorkDatesPicker({ period, dates, calendarDates, lineCode, disabled, onChange }: Props) {
  const [year, month] = period.split('-').map(Number) as [number, number];
  const total = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Kolom pertama = Senin.
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const iso = (day: number): string => `${period}-${pad(day)}`;
  const selected = new Set(dates);
  const holidays = new Set(Array.from({ length: total }, (_, i) => iso(i + 1)).filter((d) => !calendarDates.includes(d)));
  const toggle = (date: string) => onChange([...(selected.has(date) ? dates.filter((d) => d !== date) : [...dates, date])].sort());
  const lastWeek = Array.from({ length: Math.min(7, total) }, (_, i) => iso(total - i)).reverse();
  return (
    <div className="work-dates-picker" role="group" aria-label={`Tanggal kerja ${lineCode}`}>
      <div className="work-dates-actions">
        <strong>{dates.length ? `${dates.length} hari dipilih (tgl ${formatDateRanges(dates)})` : 'Belum ada tanggal dipilih'}</strong>
        <button type="button" className="btn" disabled={disabled} onClick={() => onChange([...calendarDates])}>
          Ikuti kalender kerja
        </button>
        <button type="button" className="btn" disabled={disabled} onClick={() => onChange(lastWeek)}>
          7 hari terakhir
        </button>
        <button type="button" className="btn" disabled={disabled || !dates.length} onClick={() => onChange([])}>
          Kosongkan
        </button>
      </div>
      <div className="work-dates-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 3rem)', gap: '0.25rem' }}>
        {WEEKDAYS.map((w) => (
          <span key={w} style={{ textAlign: 'center', opacity: 0.7 }}>
            {w}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`blank-${i}`} />
        ))}
        {Array.from({ length: total }, (_, i) => {
          const date = iso(i + 1);
          const on = selected.has(date);
          return (
            <button
              key={date}
              type="button"
              className={on ? 'btn pri' : 'btn'}
              aria-pressed={on}
              aria-label={`${lineCode} tanggal ${i + 1}${holidays.has(date) ? ' (libur kalender)' : ''}`}
              title={holidays.has(date) ? 'Libur menurut kalender kerja lokasi' : undefined}
              disabled={disabled}
              style={holidays.has(date) && !on ? { opacity: 0.55 } : undefined}
              onClick={() => toggle(date)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}

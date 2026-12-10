import type { MonitoringPatch, Report } from '../types';
import { fmt, pct, sumOf } from '../utils/calculations';

interface Props {
  /** Laporan shift terurut menurut nomor shift. */
  readonly sorted: readonly Report[];
  readonly shifts: readonly number[];
  readonly shift: number;
  readonly day: number;
  readonly cutoffDay: number;
  readonly actual: number | null;
  readonly loading: boolean;
  /** Laporan shift tidak bisa dibaca (tanpa izin / gagal dimuat); beda dengan memang kosong. */
  readonly blocked: boolean;
  readonly set: MonitoringPatch;
  readonly band: (a: number | null, t: number | null) => string;
}

/** Kartu output per shift; klik kartu untuk memfilter detail ke shift itu. */
export function ShiftOutputChart({ sorted, shifts, shift, day, cutoffDay, actual, loading, blocked, set, band }: Props) {
  return (
    <section className="subpanel">
      <div className="subhead">
        <h3>Output per Shift</h3>
        {shift ? (
          <button type="button" className="btn" data-shift="0" onClick={() => set({ shift: 0 })}>
            Semua shift
          </button>
        ) : null}
      </div>
      {shifts.length ? (
        <>
          <div className="shifts">
            {shifts.map((n) => {
              const list = sorted.filter((r) => (r.shift ?? 0) === n);
              const value = sumOf(list, (r) => r.actual);
              const plan = sumOf(list, (r) => r.plan);
              const b = band(value, plan);
              return (
                <button
                  key={n}
                  type="button"
                  className="shift"
                  data-shift={n}
                  aria-pressed={shift === n}
                  onClick={() => set({ shift: shift === n ? 0 : n })}
                >
                  {`Shift ${n}`}
                  <strong className={b}>
                    {fmt(value)} <small>pcs</small>
                  </strong>
                  {b ? <small className={b}>{pct(value, plan)}</small> : null}
                </button>
              );
            })}
          </div>
          <p>
            Total {fmt(actual)} pcs · {sorted.length} laporan shift
          </p>
        </>
      ) : (
        <p>
          {blocked
            ? 'Laporan shift tidak tersedia.'
            : loading
              ? 'Memuat…'
              : day > cutoffDay
                ? 'Tanggal ini melewati batas data.'
                : 'Belum ada laporan shift di tanggal ini.'}
        </p>
      )}
    </section>
  );
}

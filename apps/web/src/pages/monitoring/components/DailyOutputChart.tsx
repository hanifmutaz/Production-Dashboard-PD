import type { CSSProperties } from 'react';
import type { MonitoringModel } from '../hooks/useMonitoringData';
import type { MonitoringPatch, MRow } from '../types';
import { compactQty, fmt, pct } from '../utils/calculations';

interface Props {
  readonly row: MRow;
  readonly day: number;
  /** Output line pada tanggal terpilih (null = belum tercatat). */
  readonly actual: number | null;
  readonly set: MonitoringPatch;
  /** Hari kerja menurut kalender lokasi line ini; libur → tanpa target. */
  readonly isWork: (day: number) => boolean;
  readonly model: Pick<MonitoringModel, 'period' | 'band' | 'dailyOutput' | 'dayTarget'>;
}

/** Grafik batang output harian satu bulan penuh; klik batang untuk berpindah tanggal. */
export function DailyOutputChart({ row, day, actual, set, isWork, model }: Props) {
  const { nDays, cutoffDay, monthName } = model.period;
  const { dailyOutput, dayTarget, band } = model;
  const max = Math.max(
    1,
    row.dailyTarget ?? 0,
    ...Array.from({ length: nDays }, (_, i) => Math.max(dayTarget(row, i + 1) ?? 0, dailyOutput(row, i + 1) ?? 0)),
  );
  const bars = Array.from({ length: nDays }, (_, i) => i + 1).map((d) => {
    const q = dailyOutput(row, d);
    const future = d > cutoffDay;
    const t = isWork(d) ? dayTarget(row, d) : null;
    const b = band(q, t);
    const desc = `${d} ${monthName} · ${q === null ? (future ? 'Data belum tersedia' : 'Output belum tercatat') : `${fmt(q)} pcs`}${t === null ? '' : ` · Target ${fmt(t)} pcs · ${pct(q, t)}`}`;
    return (
      <button
        key={d}
        type="button"
        className={`bar${d === day ? ' chosen' : ''}${b ? ` ${b}` : ''}${future ? ' future' : ''}`}
        data-chart-day={d}
        aria-pressed={d === day}
        data-tip={desc}
        aria-label={desc}
        onClick={() => set({ day: d, shift: 0, lossCategory: '' })}
      >
        <span className="bar-plot">
          {t === null ? null : <span className="bar-target" style={{ bottom: `${(t / max) * 84}%` }}></span>}
          {q && q > 0 ? (
            <span className="bar-fill" style={{ height: `${(q / max) * 84}%` }}>
              <span className={`bar-value${q >= 10000 ? ' long' : ''}`}>
                <span className="bar-value-compact">{compactQty(q)}</span>
                <span className="bar-value-exact">{fmt(q)}</span>
              </span>
            </span>
          ) : null}
        </span>
        <span>{d}</span>
      </button>
    );
  });
  return (
    <section className="subpanel">
      <div className="subhead">
        <h3>Output Harian</h3>
        <span className="muted">
          {day} {monthName.slice(0, 3)} ·{' '}
          {actual === null ? (
            <span className="muted">Output belum tercatat</span>
          ) : (
            <strong className="line-chart-actual">
              {fmt(actual)} <small>pcs</small>
            </strong>
          )}
        </span>
      </div>
      <div className="chart" style={{ '--chart-days': nDays } as CSSProperties} aria-label={`Grafik output harian ${monthName}`}>
        {bars}
      </div>
      <div className="chart-legend">
        <span>
          <i></i>Actual
        </span>
        <span>
          <i className="target-marker"></i>
          {row.dailyTarget !== null ? 'Plan harian (target line)' : 'Plan harian (i-Reporter)'}
        </span>
      </div>
    </section>
  );
}

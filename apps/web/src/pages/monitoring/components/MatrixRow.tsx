import { noOutputReasonLabel, noOutputShiftLabel } from '@v3/shared';
import { achievementLabel } from '../../../lib/achievement';
import { siteName } from '../../../lib/sites';
import { isPlanned } from '../../../lib/siteSummary';
import type { MonitoringModel } from '../hooks/useMonitoringData';
import type { CellTip, MRow } from '../types';
import { fmt, gapFor, isIdle, pct, ratio, signed } from '../utils/calculations';
import type { MatrixHandlers } from './TargetActualMatrix';

export type RowModel = Pick<
  MonitoringModel,
  'kpi' | 'period' | 'reasons' | 'band' | 'dailyOutput' | 'dayClass' | 'slotsOf' | 'pendingCount'
>;

interface Props extends MatrixHandlers {
  readonly row: MRow;
  /** Tanggal yang sedang tampil di kolom harian. */
  readonly days: readonly number[];
  readonly model: RowModel;
  readonly combined: boolean;
  readonly selectedLine: string;
  readonly selectedDay: number;
  readonly activeTip: CellTip | null;
}

/** Satu baris line: ringkasan bulanan + sel output per tanggal (klik untuk membuka detail/alasan). */
export function MatrixRow({
  row: r,
  days,
  model,
  combined,
  selectedLine,
  selectedDay,
  activeTip,
  onPickLine,
  onPickCell,
  onShowTip,
  onHideTip,
}: Props) {
  const { kpi, period, reasons, band, dailyOutput, dayClass, slotsOf, pendingCount } = model;
  const active = r.line === selectedLine;
  const pending = pendingCount(r);
  return (
    <tr id={`row-${r.line}`} className={active ? 'selected' : ''}>
      <td>
        <button type="button" className="line-pick" data-line={r.line} aria-pressed={active} onClick={() => onPickLine(r.line)}>
          {r.line}
          {combined ? <small className="line-site">{siteName(r.site)}</small> : null}
        </button>
        {isIdle(r) ? (
          <small className="line-note idle" data-tip="Tidak ada target dan tidak ada output bulan ini">
            Tidak ada plan
          </small>
        ) : pending > 0 ? (
          <small
            className="line-note pending"
            data-tip={`${pending} hari ada target tetapi tanpa output (atau ada shift yang tidak jalan) dan belum diberi alasan`}
          >
            Belum diisi · {pending}
          </small>
        ) : null}
      </td>
      <td data-tip={r.product || undefined}>{r.product || '—'}</td>
      <td data-tip={`${r.scheme} shift`}>{r.scheme} sh</td>
      <td>{fmt(r.days)}</td>
      <td>{fmt(r.monthly)}</td>
      <td>{fmt(r.dailyTarget)}</td>
      <td>{fmt(r.actual)}</td>
      <td>{r.monthly === null ? '—' : fmt(r.toDate)}</td>
      <td>
        <span className="gap-pill">{signed(gapFor(r))}</span>
      </td>
      <td>
        <strong className={band(r.actual, r.toDate)} data-tip={achievementLabel(ratio(r.actual, r.toDate), kpi)}>
          {pct(r.actual, isPlanned(r) ? r.toDate : null)}
        </strong>
      </td>
      {days.map((d, i) => {
        const q = dailyOutput(r, d);
        const chosen = active && d === selectedDay;
        const slots = slotsOf(r, d);
        const cellPending = slots.some((s) => s.pending);
        const cellNote = slots.some((s) => s.note);
        const reasonText = slots
          .flatMap((s) =>
            s.note
              ? [
                  `${s.shift ? `${noOutputShiftLabel(s.shift)}: ` : ''}${noOutputReasonLabel(s.note.reason, reasons)}${s.note.note ? ` — ${s.note.note}` : ''}`,
                ]
              : [],
          )
          .join('; ');
        return (
          <td key={d} className={i === 0 ? 'group-divider' : ''}>
            <button
              type="button"
              className={`cell-pick ${dayClass(r, d)}${chosen ? ' chosen' : ''}`}
              data-line={r.line}
              data-day={d}
              aria-pressed={chosen}
              aria-label={`${r.line}, ${d} ${period.monthName}, ${q === null ? 'belum ada output tercatat' : `${fmt(q)} pcs`}${cellNote ? `, alasan: ${reasonText}` : ''}${cellPending ? ', alasan belum diisi' : ''}`}
              aria-describedby={
                activeTip?.anchor.dataset.line === r.line && activeTip?.anchor.dataset.day === String(d) ? 'monitoring-cell-tip' : undefined
              }
              onMouseEnter={(e) => onShowTip(e, r, d)}
              onMouseLeave={onHideTip}
              onFocus={(e) => onShowTip(e, r, d)}
              onBlur={onHideTip}
              onClick={() => onPickCell(r, d)}
            >
              {fmt(q)}
              {cellPending ? (
                <i className="nd pending" aria-hidden="true" />
              ) : cellNote ? (
                <i className="nd filled" aria-hidden="true" />
              ) : null}
            </button>
          </td>
        );
      })}
    </tr>
  );
}

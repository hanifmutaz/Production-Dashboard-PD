import { RouteLink } from '../../../components/RouteLink';
import type { ReactNode } from 'react';
import type { CycleTimeSlot, RejectItem } from '@v3/shared';
import type { MonitoringPatch, MonitoringState, MRow, Report, StopEvent } from '../types';
import { computeLossStats, cycleTimeByShift, filterEventsByShift, fmtDecimal as fmt, signedDecimal as signed, sumOf } from '../utils/calculations';
import { RejectBreakdown } from './RejectBreakdown';

interface Props {
  readonly row: MRow;
  readonly state: Pick<MonitoringState, 'shift' | 'lossCategory' | 'lossMetric'>;
  readonly set: MonitoringPatch;
  /** Laporan shift yang lolos filter shift. */
  readonly selected: readonly Report[];
  readonly events: readonly StopEvent[];
  readonly rejects: readonly RejectItem[];
  readonly dayLabel: string;
  readonly loading: boolean;
  /** Laporan shift tidak bisa dibaca (tanpa izin / gagal dimuat); beda dengan memang kosong. */
  readonly blocked: boolean;
}

const LOSS_KEYS = [
  ['Availability Loss', 'availability_loss'],
  ['Quality Loss', 'quality_loss'],
  ['Performance Loss', 'performance_loss'],
] as const;

/** Satu baris tooltip CT untuk satu produk/slot. */
const slotLine = (x: CycleTimeSlot): string => {
  const gap = x.swi && x.actual ? Math.round(((x.actual - x.swi) / x.swi) * 1000) / 10 : null;
  return `${x.name ?? 'Produk'}: SWI ${fmt(x.swi)} → Actual ${fmt(x.actual)} detik · qty ${fmt(x.qty)}${gap === null ? '' : ` · ${signed(gap)}%`}`;
};

const duration = (v: number | null, small = false): ReactNode =>
  v === null ? (
    '—'
  ) : small ? (
    <>
      {fmt(v)} <small>menit</small>
    </>
  ) : (
    `${fmt(v)} menit`
  );

/** Tab "Breakdown & Penyebab": loss, cycle time per shift, kategori penyebab, rincian remark, dan reject. */
export function LossBreakdown({ row, state, set, selected, events, rejects, dayLabel, loading, blocked }: Props) {
  const evs = filterEventsByShift(events, state.shift);
  const stats = computeLossStats(selected, evs, state.lossMetric);
  const { leaders, topCount, metric, max, total, ranked, sumMinutes, countTotal } = stats;
  const chosen = state.lossCategory;
  const matching = evs.filter((e) => !chosen || e.kategori === chosen);
  const ctShifts = cycleTimeByShift(selected);
  const matchingMax = Math.max(1, ...matching.map((m) => m.minute ?? 0));
  return (
    <section className="subpanel detail-table">
      <div className="subhead">
        <h3>Breakdown &amp; Penyebab</h3>
        <div className="detail-actions">
          <span className="badge">{state.shift ? `Shift ${state.shift}` : 'Semua shift'}</span>
          <RouteLink className="btn" to={`stoptime-${row.site}`} hideWhenBlocked>
            Lihat Stoptime
          </RouteLink>
        </div>
      </div>
      <div className="loss-summary">
        {LOSS_KEYS.map(([label, key]) => (
          <div key={key} data-loss={key.replace('_loss', '')}>
            {label}
            <strong className="metric-inline">
              {duration(
                sumOf(selected, (r) => r[key]),
                true,
              )}
            </strong>
          </div>
        ))}
        <div className="loss-top" data-loss="top">
          Kategori terbanyak
          <strong>
            {leaders.join(', ') || '—'}
            {topCount ? (
              <small>
                {' '}
                {fmt(topCount)}×{leaders.length > 1 ? ' masing-masing' : ''}
              </small>
            ) : null}
          </strong>
        </div>
        {(ctShifts.length ? ctShifts : [null]).map((cell) => {
          const n = cell?.n ?? 0;
          const ct = cell?.ct ?? null;
          const empty = !ct || (ct.swi === null && ct.actual === null);
          // Tooltip: satu baris per produk (SWI → Actual, qty, selisih), supaya CT tiap produk kelihatan walau kartu menampilkan rata-rata.
          const detail = ct ? ct.slots.map(slotLine).join('\n') : '';
          const heading = ct && ct.slots.length > 1 ? `Cycle Time per produk (${ct.slots.length} produk, rata-rata berbobot qty)\n` : '';
          return (
            <div
              className="ct-card"
              data-shift={n}
              key={n}
              data-tip={detail ? heading + detail : undefined}
              {...(detail ? { tabIndex: 0 } : {})}
            >
              {ctShifts.length > 1 || n ? `Cycle Time Shift ${n || '—'}` : 'Cycle Time'}
              <strong className="metric-inline">
                {empty || !ct ? (
                  '—'
                ) : (
                  <>
                    <span className={ct.slow ? 'neg' : 'pos'}>
                      {fmt(ct.swi)} → {fmt(ct.actual)}
                    </span>{' '}
                    <small>detik</small>
                    {ct.gapPct !== null ? <small className={ct.slow ? 'neg' : 'pos'}> {signed(ct.gapPct)}%</small> : null}
                    {ct.slots.length > 1 ? <small> · {ct.slots.length} produk</small> : null}
                  </>
                )}
              </strong>
            </div>
          );
        })}
      </div>
      <div className="loss-layout">
        <div className="loss-panel">
          <div className="subhead">
            <h4>Kategori Penyebab</h4>
            <div className="loss-measures" aria-label="Metrik grafik kategori">
              {(
                [
                  ['count', 'Kejadian'],
                  ['minutes', 'Durasi'],
                ] as const
              ).map(([v, l]) => (
                <button
                  key={v}
                  className="btn"
                  type="button"
                  data-loss-metric={v}
                  aria-pressed={metric === v}
                  disabled={v === 'count' && !evs.length}
                  onClick={() => set({ lossMetric: v })}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Kategori</th>
                <th className="num">Kejadian</th>
                <th className="num">Durasi</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map(({ name, minutes, count }) => {
                const v = metric === 'count' ? (count ?? 0) : (minutes ?? 0);
                return (
                  <tr key={name}>
                    <td>
                      <button
                        type="button"
                        className="loss-category"
                        data-loss-category={name}
                        aria-pressed={chosen === name}
                        onClick={() => set({ lossCategory: chosen === name ? '' : name })}
                      >
                        <span className="loss-name">
                          <i className="cat-dot" data-cat={name} aria-hidden="true"></i>
                          {name}
                          <small>{total > 0 ? `${Math.round((v / total) * 100)}%` : '—'}</small>
                        </span>
                        <span className="loss-track" aria-hidden="true">
                          <i style={{ width: `${Math.max(0, (v / max) * 100)}%` }}></i>
                        </span>
                      </button>
                    </td>
                    <td className="num">{count === null ? '—' : `${fmt(count)}×`}</td>
                    <td className="num">{duration(minutes)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className="num">{countTotal === null ? '—' : `${fmt(countTotal)}×`}</td>
                <td className="num">{duration(sumMinutes)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="loss-panel loss-events">
          <div className="subhead">
            <h4>Rincian Remark{chosen ? ` · ${chosen}` : ''}</h4>
            {chosen ? (
              <button className="btn" type="button" data-loss-category="" onClick={() => set({ lossCategory: '' })}>
                Semua kategori
              </button>
            ) : null}
          </div>
          {matching.length ? (
            <div className="hscroll">
              <table>
                <thead>
                  <tr>
                    <th>Shift</th>
                    {!chosen ? <th>Kategori</th> : null}
                    <th>Masalah</th>
                    <th className="num">Durasi</th>
                  </tr>
                </thead>
                <tbody>
                  {matching.map((e, i) => (
                    <tr key={i}>
                      <td>{e.shift ? e.shift.replace(/\s*\(.*\)/, '') : '—'}</td>
                      {!chosen ? (
                        <td>
                          <span className="cat-chip">
                            <i className="cat-dot" data-cat={e.kategori ?? ''} aria-hidden="true"></i>
                            {e.kategori ?? '—'}
                          </span>
                        </td>
                      ) : null}
                      <td className="loss-issue">{e.masalah ?? '—'}</td>
                      <td className="num loss-dur">
                        {duration(e.minute)}
                        <span className="loss-mini" aria-hidden="true">
                          <i style={{ width: `${Math.max(0, ((e.minute ?? 0) / matchingMax) * 100)}%` }}></i>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={chosen ? 2 : 3}>
                      Total {fmt(matching.length)} kejadian
                    </th>
                    <td className="num">{duration(matching.reduce<number>((a, e) => a + (e.minute ?? 0), 0))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <p>
              {blocked
                ? 'Laporan shift tidak tersedia.'
                : selected.length
                  ? 'Tidak ada durasi tercatat untuk pilihan ini.'
                  : 'Belum ada laporan shift pada tanggal ini.'}
            </p>
          )}
        </div>
      </div>
      <RejectBreakdown rejects={rejects} dayLabel={dayLabel} loading={loading} />
    </section>
  );
}

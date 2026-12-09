import type { SyntheticEvent } from 'react';
import { AchievementLegend } from '../../../lib/achievement';
import { Icon } from '../../../lib/icons';
import { pad } from '../../../lib/dates';
import type { MonitoringModel } from '../hooks/useMonitoringData';
import type { CellTip, MonitoringPatch, MonitoringState, MRow } from '../types';
import { fmt } from '../utils/calculations';
import { LocationTabs } from './LocationTabs';
import { MatrixRow } from './MatrixRow';
import { MonitoringFilters } from './MonitoringFilters';

export interface MatrixHandlers {
  readonly onPickLine: (line: string) => void;
  /** Klik sel tanggal: pilih line+tanggal, dan buka popup alasan bila perlu. */
  readonly onPickCell: (row: MRow, day: number) => void;
  readonly onShowTip: (e: SyntheticEvent<HTMLElement>, row: MRow, day: number) => void;
  readonly onHideTip: () => void;
}

interface Props extends MatrixHandlers {
  readonly rows: readonly MRow[];
  readonly state: MonitoringState;
  readonly set: MonitoringPatch;
  readonly model: Pick<
    MonitoringModel,
    | 'kpi'
    | 'sites'
    | 'visible'
    | 'multi'
    | 'loading'
    | 'period'
    | 'reasons'
    | 'band'
    | 'dailyOutput'
    | 'dayClass'
    | 'slotsOf'
    | 'pendingOf'
    | 'pendingCount'
  >;
  readonly activeTip: CellTip | null;
  readonly onOpenCalendar: () => void;
}

const HEADER = ['Line', 'Series', 'Shift', 'Hari kerja', 'Target bln', 'Target/hari', 'Actual', 'Target s/d', 'Gap', 'Achv.'];

/** Panel "Target vs Actual": filter, tab lokasi, matriks line × tanggal, total harian, dan navigasi minggu. */
export function TargetActualMatrix({ rows, state, set, model, activeTip, onOpenCalendar, ...handlers }: Props) {
  const { kpi, sites, visible, multi, loading, period } = model;
  const { nDays, mon } = period;
  const ds = Array.from({ length: Math.min(7, nDays + 1 - state.start) }, (_, i) => state.start + i);
  const combined = state.location === 'all';
  return (
    <section className="panel" id="matrix-panel" aria-labelledby="matrix-title">
      <header className="module-head">
        <div>
          <h2 id="matrix-title">Target vs Actual</h2>
          <p>Pilih tanggal untuk membuka detail shift dan penyebab.</p>
        </div>
        <MonitoringFilters status={state.status} hideIdle={state.hideIdle} set={set} onOpenCalendar={onOpenCalendar} />
      </header>
      {multi && <LocationTabs visible={visible} location={state.location} set={set} />}
      <div
        id="location-table"
        role={multi ? 'tabpanel' : 'region'}
        aria-labelledby={multi ? `location-tab-${state.location}` : 'matrix-title'}
      >
        <div
          className="matrix-scroll"
          id="matrix-scroll"
          tabIndex={0}
          aria-label="Tabel output per line dan tanggal"
          {...(combined ? { 'data-combined': '' } : {})}
        >
          <table className="matrix">
            <colgroup id="matrix-columns">
              {[combined ? 100 : 85, 120, 47, 46, 68, 80, 68, 88, 96, 68].map((w, i) => (
                <col key={i} style={{ width: `${w}px` }} />
              ))}
              {ds.map((d) => (
                <col key={`d${d}`} />
              ))}
            </colgroup>
            <thead id="matrix-head">
              <tr>
                {HEADER.map((t, i) => {
                  const key = i === 0 ? 'line' : i === 8 ? 'gap' : null;
                  return (
                    <th
                      scope="col"
                      key={t}
                      {...(key ? { 'aria-sort': state.sort === key ? (state.order === 1 ? 'ascending' : 'descending') : 'none' } : {})}
                    >
                      {key ? (
                        <button
                          type="button"
                          className="sort-pick"
                          data-sort={key}
                          onClick={() => set({ order: state.sort === key ? -state.order : 1, sort: key })}
                        >
                          {t}{' '}
                          <span aria-hidden="true">
                            <Icon name={state.sort === key ? (state.order === 1 ? 'up' : 'down') : 'sort'} size={13} />
                          </span>
                        </button>
                      ) : (
                        t
                      )}
                    </th>
                  );
                })}
                {ds.map((d, i) => (
                  <th
                    scope="col"
                    key={d}
                    className={`day-head ${i === 0 ? 'group-divider ' : ''}${state.line && d === state.day ? 'match-day' : ''}`}
                  >
                    {pad(d)} <small>{mon}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody id="matrix-body">
              {rows.length ? (
                rows.map((r) => (
                  <MatrixRow
                    key={r.line}
                    row={r}
                    days={ds}
                    model={model}
                    combined={combined}
                    selectedLine={state.line}
                    selectedDay={state.day}
                    activeTip={activeTip}
                    {...handlers}
                  />
                ))
              ) : (
                <tr>
                  <td colSpan={10 + ds.length} className="empty">
                    {state.location !== 'all' && sites[state.location] === 'on_hold'
                      ? 'Lokasi ini On Hold — data subcont belum tersambung.'
                      : loading
                        ? 'Memuat…'
                        : 'Tidak ada line yang cocok dengan filter.'}
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot id="matrix-totals">
              <tr>
                <th scope="row">Total Output</th>
                <td colSpan={9}></td>
                {ds.map((d, i) => {
                  const v = rows.map((r) => model.dailyOutput(r, d)).filter((x): x is number => x !== null);
                  return (
                    <td key={d} className={`matrix-total-day${i === 0 ? ' group-divider' : ''}`}>
                      {fmt(v.length ? v.reduce((a, b) => a + b, 0) : null)}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="matrix-foot">
          <div className="legend">
            <span id="rows-count" aria-live="polite">
              {rows.length} line
            </span>
            <span id="matrix-achievement-key">
              <AchievementLegend t={kpi} />
            </span>
            <span>
              <i className="off"></i>Libur
            </span>
          </div>
          <div className="date-nav">
            <button
              type="button"
              className="btn icon-btn"
              id="prev"
              aria-label="Tanggal sebelumnya"
              disabled={state.start === 1}
              onClick={() => set({ start: Math.max(1, state.start - 7) })}
            >
              <Icon name="back" size={16} />
            </button>
            <output id="range">
              {ds[0]}–{ds.at(-1)} {mon}
            </output>
            <button
              type="button"
              className="btn icon-btn"
              id="next"
              aria-label="Tanggal berikutnya"
              disabled={(ds.at(-1) ?? 0) >= nDays}
              onClick={() => set({ start: Math.min(nDays - 6, state.start + 7) })}
            >
              <Icon name="next" size={16} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

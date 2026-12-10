import type { ReactNode } from 'react';
import { siteName } from '../../../lib/sites';
import type { MonitoringModel } from '../hooks/useMonitoringData';
import type { LineInvestigationData } from '../hooks/useLineInvestigation';
import type { MonitoringPatch, MonitoringState, MRow } from '../types';
import { splitReports } from '../utils/calculations';
import { DailyOutputChart } from './DailyOutputChart';
import { LossBreakdown } from './LossBreakdown';
import { ProductReportPanel } from './ProductReportPanel';
import { ShiftOutputChart } from './ShiftOutputChart';

interface Props {
  /** Line terpilih; null = belum ada pilihan. */
  readonly row: MRow | null;
  readonly state: Pick<MonitoringState, 'day' | 'tab' | 'shift' | 'lossCategory' | 'lossMetric'>;
  readonly set: MonitoringPatch;
  readonly model: Pick<MonitoringModel, 'period' | 'band' | 'dailyOutput' | 'dayTarget' | 'isLineWork'>;
  readonly investigation: LineInvestigationData;
  /** Ringkasan "Kenapa tidak jalan?" (ReasonStrip) bila relevan untuk tanggal terpilih. */
  readonly reasonStrip: ReactNode;
}

/** Panel "Detail Investigasi" satu line: output harian, output per shift, lalu breakdown penyebab atau daftar produk. */
export function LineInvestigation({ row, state, set, model, investigation, reasonStrip }: Props) {
  const tabs = (
    <div className="tabbar" aria-label="Tampilan investigasi">
      <button type="button" className="tab" data-tab="loss" aria-pressed={state.tab === 'loss'} onClick={() => set({ tab: 'loss' })}>
        Breakdown &amp; Penyebab
      </button>
      <button type="button" className="tab" data-tab="output" aria-pressed={state.tab === 'output'} onClick={() => set({ tab: 'output' })}>
        Output &amp; Shift
      </button>
    </div>
  );
  if (!row) {
    return (
      <section className="panel detail" id="investigasi" aria-label="Detail investigasi">
        <header className="section-title">
          <div>
            <h2 id="detail-title">Detail Investigasi</h2>
            <div className="detail-context" id="detail-context"></div>
          </div>
          <div className="detail-actions">{tabs}</div>
        </header>
        <div className="detail-body" id="detail-body">
          <div className="detail-table empty">Pilih line untuk membuka detail investigasi.</div>
        </div>
      </section>
    );
  }

  const { month, monthName, cutoffDay } = model.period;
  const day = state.day;
  const isWork = (d: number): boolean => model.isLineWork(row, d);
  const { sorted, selected, shifts } = splitReports(investigation.reports, state.shift);
  const actual = model.dailyOutput(row, day);
  const dayLabel = `${day} ${monthName} ${month.slice(0, 4)}`;
  return (
    <section className="panel detail" id="investigasi" aria-label="Detail investigasi">
      <header className="section-title">
        <div>
          <h2 id="detail-title">
            Detail Line <span className="context-pill">{row.line}</span>
          </h2>
          <div className="detail-context" id="detail-context">
            <span>{siteName(row.site)}</span>
            <span>·</span>
            <span>{row.product || 'Series kosong'}</span>
            <span>·</span>
            <strong>{dayLabel}</strong>
            <span className="badge">{isWork(day) ? 'Masuk' : 'Libur'}</span>
          </div>
        </div>
        <div className="detail-actions">
          <button
            type="button"
            className="btn"
            id="back-matrix"
            onClick={(e) => {
              const root = (e.currentTarget.getRootNode() as ShadowRoot).getElementById('matrix-panel');
              root?.scrollIntoView({ block: 'start' });
            }}
          >
            Kembali ke tabel
          </button>
          {tabs}
        </div>
      </header>
      <div className="detail-body" id="detail-body">
        {reasonStrip}
        {investigation.notice ? (
          <div className="notice" role="status">
            {investigation.notice}
          </div>
        ) : null}
        <DailyOutputChart row={row} day={day} actual={actual} set={set} isWork={isWork} model={model} />
        <ShiftOutputChart
          sorted={sorted}
          shifts={shifts}
          shift={state.shift}
          day={day}
          cutoffDay={cutoffDay}
          actual={actual}
          loading={investigation.loading}
          blocked={Boolean(investigation.notice)}
          set={set}
          band={model.band}
        />
        {state.tab === 'loss' ? (
          <LossBreakdown
            row={row}
            state={state}
            set={set}
            selected={selected}
            events={investigation.events}
            rejects={investigation.rejects}
            dayLabel={dayLabel}
            loading={investigation.loading}
            blocked={Boolean(investigation.notice)}
          />
        ) : (
          <ProductReportPanel
            sorted={sorted}
            selected={selected}
            shift={state.shift}
            dayLabel={dayLabel}
            actual={actual}
            blocked={Boolean(investigation.notice)}
          />
        )}
      </div>
    </section>
  );
}

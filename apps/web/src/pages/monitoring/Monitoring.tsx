// Port <production-monitoring> mockup (web component + shadow DOM + template CSS) → data API.
// CSS template dimuat HANYA di shadow root, sama seperti mockup.
// Halaman ini hanya merangkai: data & state ada di hooks/, tampilan di components/, rumus murni di utils/.
import { useAuth } from '../../lib/auth';
import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../lib/icons';
import { CalendarDialog } from './components/CalendarDialog';
import { CellTooltip } from './components/CellTooltip';
import { LineInvestigation } from './components/LineInvestigation';
import { MonitoringKpis } from './components/MonitoringKpis';
import { NoOutputDialog } from './components/NoOutputDialog';
import { ReasonStrip } from './components/ReasonStrip';
import { SiteKpiSummary } from './components/SiteKpiSummary';
import { TargetActualMatrix } from './components/TargetActualMatrix';
import { useLineInvestigation } from './hooks/useLineInvestigation';
import { useMonitoringData } from './hooks/useMonitoringData';
import { useMonitoringFilters } from './hooks/useMonitoringFilters';
import { useNoOutputReasons } from './hooks/useNoOutputReasons';
import { useShadowRoot } from './hooks/useShadowRoot';
import templateCss from './monitoring.css?inline';
import type { MRow } from './types';
import { filterAndSortRows, totalMonthlyTarget } from './utils/calculations';

const Host = 'production-monitoring' as unknown as 'div';

export function Monitoring({ site }: { readonly site: string }) {
  const { can } = useAuth();
  const [hostRef, shadow] = useShadowRoot();
  const model = useMonitoringData();
  const { period, data, visible, multi, kpi, sites } = model;

  const calRef = useRef<HTMLDialogElement>(null);
  const [calSite, setCalSite] = useState<string>(visible[0] ?? 'internal');
  const isCalendarOpen = useCallback(() => calRef.current?.open ?? false, []);

  const { state, set } = useMonitoringFilters({
    site,
    cutoffDay: period.cutoffDay,
    nDays: period.nDays,
    defaultTab: model.defaultTab,
    isCalendarOpen,
  });
  const investigation = useLineInvestigation(state.line, period.month, state.day);
  const reasonUi = useNoOutputReasons(model);

  const rows = filterAndSortRows(data, state, model);
  const selected = rows.find((r) => r.line === state.line) ?? null;

  const total = model.summarize(data);
  const siteTotals = visible.map((s) => ({ site: s, ...model.summarize(data.filter((r) => r.site === s)) }));

  const pickLine = (line: string, day?: number): void => {
    set({ line, tab: model.defaultTab, shift: 0, lossCategory: '', ...(day ? { day } : {}) });
    const target = shadow?.getElementById('investigasi');
    if (target && (innerWidth < 800 || target.getBoundingClientRect().top > innerHeight - 120)) target.scrollIntoView({ block: 'start' });
  };
  const pickCell = (r: MRow, d: number): void => {
    pickLine(r.line, d);
    if (reasonUi.opensReason(r, d)) reasonUi.openReason(r, d);
  };
  const openCalendar = (): void => {
    setCalSite(selected?.site ?? visible[0] ?? 'internal');
    calRef.current?.showModal();
  };

  const content = (
    <>
      <style>{templateCss}</style>
      <div className="wrap">
        <div className="top">
          <div className="cutoff">
            Data sampai <b id="cutoff">{`${period.cutoffDay} ${period.monthName} ${period.month.slice(0, 4)}`}</b>
          </div>
          <div className="actions">
            <span className="snapshot">Data i-Reporter</span>
            {can('meeting.use') && (
              <button
                type="button"
                className="btn primary"
                id="meeting"
                aria-pressed={state.meeting}
                onClick={() => set({ meeting: !state.meeting })}
              >
                <span>
                  <Icon name="screen" size={16} />
                </span>
                <span>{state.meeting ? 'Keluar Mode Meeting' : 'Mode Meeting'}</span>
              </button>
            )}
          </div>
        </div>
        <MonitoringKpis total={total} monthlyTarget={totalMonthlyTarget(data)} period={period} kpi={kpi} multi={multi} />
        {multi && <SiteKpiSummary siteTotals={siteTotals} sites={sites} kpi={kpi} />}
        <TargetActualMatrix
          rows={rows}
          state={state}
          set={set}
          model={model}
          activeTip={reasonUi.tip}
          onOpenCalendar={openCalendar}
          onPickLine={pickLine}
          onPickCell={pickCell}
          onShowTip={reasonUi.showTip}
          onHideTip={reasonUi.hideTip}
        />
        <LineInvestigation
          row={selected}
          state={state}
          set={set}
          model={model}
          investigation={investigation}
          reasonStrip={
            selected ? (
              <ReasonStrip
                row={selected}
                day={state.day}
                model={model}
                canEdit={reasonUi.canEditRow(selected)}
                onOpen={() => reasonUi.openReason(selected, state.day)}
              />
            ) : null
          }
        />
        <p className="footer">Sumber: laporan i-Reporter (ConMas) · target line dari Settings → Target Produksi.</p>
      </div>
      <CellTooltip tip={reasonUi.tip} tipRef={reasonUi.tipRef} />
      <NoOutputDialog dialog={reasonUi.dialog} reasons={model.reasons} onReload={model.reloadNotes} />
      <CalendarDialog
        dialogRef={calRef}
        period={period}
        multi={multi}
        visible={visible}
        site={calSite}
        onSiteChange={setCalSite}
        isWork={model.isWork}
      />
    </>
  );

  return (
    <div className="page monitoring-page">
      <div id="monitoring-mount">
        <Host ref={hostRef} {...{ site: state.location }} {...(state.meeting ? { meeting: '' } : {})}>
          {null}
        </Host>
        {shadow ? createPortal(content, shadow) : null}
      </div>
    </div>
  );
}

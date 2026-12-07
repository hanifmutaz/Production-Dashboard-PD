// Port <production-monitoring> mockup (web component + shadow DOM + template CSS) → data API.
// CSS template dimuat HANYA di shadow root, sama seperti mockup.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  DEFAULT_SHIFT_CONFIG,
  needsNoOutputReason,
  noOutputReasonLabel,
  noOutputReasonPending,
  resolveNoOutputReasons,
  summarizeCycleTime,
  workProgress,
  type LineDayMetrics,
  type NoOutputDay,
  type RejectItem,
  type ShiftConfig,
} from '@v3/shared';
import { NoOutputReasonBox, type LineNote } from '../components/NoOutputReasonBox';
import templateCss from '../styles/monitoring-template.css?inline';
import { AchievementCaption, AchievementLegend, achievementBand, achievementLabel } from '../lib/achievement';
import { useAuth } from '../lib/auth';
import { dayList, lastOfMonth, pad } from '../lib/dates';
import { MON } from '../lib/format';
import { Icon } from '../lib/icons';
import { useConfig } from '../lib/kpi';
import { siteName, visibleSites } from '../lib/sites';
import { isPlanned, summarizeRows } from '../lib/siteSummary';
import { useApi } from '../lib/useApi';
import { useServerNow } from '../lib/useServerNow';

const Host = 'production-monitoring' as unknown as 'div';

const numberFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const oneDecimal = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const compactNumber = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
const fmt = (x: number | null | undefined): string =>
  x === null || x === undefined ? '—' : numberFormat.format(Math.abs(x) < 0.000001 ? 0 : x);
const signed = (x: number | null): string => (x !== null && x > 0 ? `+${fmt(x)}` : fmt(x));
const grade = (x: number | null): string => (x === null ? '' : x < -0.000001 ? 'neg' : x > 0.000001 ? 'pos' : '');
const pct = (a: number | null, t: number | null): string =>
  t !== null && t > 0 && a !== null ? `${oneDecimal.format((a / t) * 100)}%` : '—';
const ratio = (a: number | null, t: number | null): number | null => (t !== null && t > 0 && a !== null ? (a / t) * 100 : null);
const compactQty = (v: number): string => (v < 1000 ? fmt(v) : `${compactNumber.format(v / 1000)}k`);

interface LineRow {
  readonly line_code: string;
  /** Series: isian manual master, atau otomatis dari nama produk ConMas. */
  readonly series: string;
  readonly shift_scheme: number;
  readonly location: string;
}
interface Planning {
  readonly lines: readonly { readonly line_code: string; readonly target: number; readonly work_days: number }[];
}
interface Report {
  readonly line: string;
  readonly tanggal: string;
  readonly shift: number | null;
  readonly shiftLabel: string | null;
  readonly actual: number | null;
  readonly plan: number | null;
  readonly categories: readonly (number | null)[];
  readonly availability_loss: number | null;
  readonly performance_loss: number | null;
  readonly quality_loss: number | null;
  /** [nama produk, CL No, MO No, qty slot, CT SWI (detik), CT Actual (detik)] */
  readonly items: readonly (readonly [string | null, string | null, string | null, number | null, number | null, number | null])[];
}
interface StopEvent {
  readonly line: string;
  readonly date: string;
  readonly shift: string | null;
  readonly kategori: string | null;
  readonly masalah: string | null;
  readonly minute: number | null;
}

interface CellTip {
  readonly anchor: HTMLElement;
  readonly title: string;
  readonly body: string;
  readonly foot: string;
}

interface MRow {
  readonly line: string;
  readonly site: string;
  readonly product: string;
  readonly scheme: number;
  readonly monthly: number | null;
  readonly days: number;
  readonly dailyTarget: number | null;
  readonly actual: number | null;
  readonly toDate: number | null;
  readonly gap: number | null;
  readonly daily: ReadonlyMap<number, LineDayMetrics>;
}

// Urutan kategori di reports.categories: Machine, Man, Material, Method, Other.
const LOSS_CATS: [string, number][] = [
  ['Man', 1],
  ['Method', 3],
  ['Material', 2],
  ['Machine', 0],
  ['Other', 4],
];

function useShadow(): [React.RefObject<HTMLDivElement | null>, ShadowRoot | null] {
  const ref = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sr = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    setRoot(sr);
  }, []);
  return [ref, root];
}

export function Monitoring({ site }: { readonly site: string }) {
  const [hostRef, shadow] = useShadow();
  const { me, can } = useAuth();
  const { kpi, raw, sites } = useConfig();
  const visible = visibleSites(me);
  const multi = visible.length > 1;
  const today = me?.today ?? '';
  const month = today.slice(0, 7);
  const monthEnd = lastOfMonth(month);
  const cutoffDay = Number(today.slice(8));
  const nDays = Number(monthEnd.slice(8));
  const mon = (MON[Number(month.slice(5)) - 1] ?? '').slice(0, 3);
  const defaultTab =
    String((raw.get('config.display')?.value as { investigation?: string } | undefined)?.investigation ?? 'loss') === 'output'
      ? 'output'
      : 'loss';

  const [state, setState] = useState({
    location: site,
    status: '',
    sort: 'source',
    order: 1,
    line: '',
    day: cutoffDay,
    start: Math.max(1, Math.min(nDays - 6, cutoffDay - 3)),
    tab: defaultTab as 'loss' | 'output',
    shift: 0,
    meeting: false,
    lossCategory: '',
    lossMetric: 'minutes' as 'minutes' | 'count',
    hideIdle: false,
  });
  useEffect(() => setState((s) => ({ ...s, location: site, line: '', shift: 0, lossCategory: '' })), [site]);
  const set = (p: Partial<typeof state>): void => setState((s) => ({ ...s, ...p }));

  const lines = useApi<LineRow[]>('/api/v3/lines');
  const planning = useApi<Planning>(`/api/v3/planning?year=${month.slice(0, 4)}&month=${Number(month.slice(5))}`);
  const shiftCfg = useApi<Record<string, Partial<ShiftConfig>>>('/api/v3/settings/shift');
  const nowWib = useServerNow(me?.now);
  const metricsPath = `/api/v3/reporting/line-metrics?start=${month}-01&end=${today}&perDay=1&location=`;
  const calendarPath = `/api/v3/executive/calendar?year=${month.slice(0, 4)}&month=${Number(month.slice(5))}&tempat=`;
  const minternal = useApi<{ rows: LineDayMetrics[] }>(sites.internal === 'ok' ? metricsPath + 'internal' : null);
  const cinternal = useApi<{ holidays: string[] }>(sites.internal === 'ok' ? calendarPath + 'internal' : null);
  const msgp = useApi<{ rows: LineDayMetrics[] }>(sites.sgp === 'ok' ? metricsPath + 'sgp' : null);
  const csgp = useApi<{ holidays: string[] }>(sites.sgp === 'ok' ? calendarPath + 'sgp' : null);
  const msystech = useApi<{ rows: LineDayMetrics[] }>(sites.systech === 'ok' ? metricsPath + 'systech' : null);
  const csystech = useApi<{ holidays: string[] }>(sites.systech === 'ok' ? calendarPath + 'systech' : null);
  const metrics = {
    data: { rows: [...(minternal.data?.rows ?? []), ...(msgp.data?.rows ?? []), ...(msystech.data?.rows ?? [])] },
    loading: minternal.loading || msgp.loading || msystech.loading,
  };
  const calendars: Record<string, string[]> = {
    internal: cinternal.data?.holidays ?? [],
    sgp: csgp.data?.holidays ?? [],
    systech: csystech.data?.holidays ?? [],
  };
  const selDate = `${month}-${pad(state.day)}`;
  const reports = useApi<Report[]>(
    state.line ? `/api/v3/reporting/reports?start=${selDate}&end=${selDate}&line=${encodeURIComponent(state.line)}` : null,
  );
  const events = useApi<{ events: StopEvent[] }>(
    state.line ? `/api/v3/reporting/stoptime?start=${selDate}&end=${selDate}&line=${encodeURIComponent(state.line)}` : null,
  );
  const rejects = useApi<RejectItem[]>(
    state.line ? `/api/v3/reporting/reject?start=${selDate}&end=${selDate}&line=${encodeURIComponent(state.line)}` : null,
  );
  // Keterangan manual "kenapa tidak jalan" (tabel line_day_notes, DB dashboard) untuk bulan berjalan.
  const notes = useApi<LineNote[]>(today ? `/api/v3/line-notes?start=${month}-01&end=${monthEnd}` : null);
  const noteMap = new Map((notes.data ?? []).map((n) => [`${n.line_code}|${n.day}`, n]));
  const calRef = useRef<HTMLDialogElement>(null);
  // Daftar alasan dari Settings → Downtime & Defect → Alasan line tidak jalan (bawaan bila belum disimpan).
  const reasons = resolveNoOutputReasons((raw.get('config.no_output_reasons')?.value as { rows?: unknown } | undefined)?.rows);
  const reasonDlg = useRef<HTMLDialogElement>(null);
  const [reasonTarget, setReasonTarget] = useState<{ line: string; day: number } | null>(null);
  const [tip, setTip] = useState<CellTip | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!tip || !tipRef.current) return;
    const bubble = tipRef.current;
    const anchor = tip.anchor;
    const gap = 6;
    const edge = 10;
    const reposition = (): void => {
      if (!anchor.isConnected || !bubble.isConnected) return;
      const a = anchor.getBoundingClientRect();
      const scroller = anchor.closest('.matrix-scroll');
      const visibleRect = scroller?.getBoundingClientRect();
      if (
        visibleRect &&
        (a.bottom < visibleRect.top || a.top > visibleRect.bottom || a.right < visibleRect.left || a.left > visibleRect.right)
      ) {
        bubble.style.visibility = 'hidden';
        return;
      }
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      if (a.bottom < 0 || a.top > vh || a.right < 0 || a.left > vw) {
        bubble.style.visibility = 'hidden';
        return;
      }
      const w = bubble.offsetWidth;
      const h = bubble.offsetHeight;
      const above = a.top - edge;
      const below = vh - a.bottom - edge;
      const side = above >= h + gap || above >= below ? 'top' : 'bottom';
      // Keep the bubble centered over its own cell, not the entire matrix.
      const x = Math.max(edge, Math.min(a.left + a.width / 2 - w / 2, vw - w - edge));
      const naturalY = side === 'top' ? a.top - h - gap : a.bottom + gap;
      const y = Math.max(edge, Math.min(naturalY, vh - h - edge));
      bubble.style.left = `${x}px`;
      bubble.style.top = `${y}px`;
      bubble.style.visibility = 'visible';
      bubble.dataset.side = side;
      bubble.style.setProperty('--tip-arrow-x', `${Math.max(12, Math.min(w - 12, a.left + a.width / 2 - x))}px`);
    };
    reposition();
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reposition) : null;
    observer?.observe(bubble);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
      observer?.disconnect();
    };
  }, [tip]);
  useEffect(() => {
    const dismiss = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setTip(null);
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, []);
  const [calSite, setCalSite] = useState<string>(visible[0] ?? 'internal');

  const isWork = (day: number, loc = calSite) => !(calendars[loc] ?? []).includes(`${month}-${pad(day)}`);
  const elapsedWork = (day: number, loc: string) =>
    dayList(`${month}-01`, `${month}-${pad(day)}`).filter((d) => !(calendars[loc] ?? []).includes(d)).length;
  // Hari kerja berjalan (pecahan): hari kerja penuh yang sudah lewat + progres jam kerja hari yang sedang berjalan,
  // menurut jam shift lokasi dan skema shift line. Sebelum jam shift termuat → hitung hari kerja utuh seperti semula.
  const workedDays = (r: { readonly site: string; readonly scheme: number }): number => {
    const cfg = shiftCfg.data?.[r.site];
    if (!cfg) return elapsedWork(cutoffDay, r.site);
    const full: ShiftConfig = { ...DEFAULT_SHIFT_CONFIG, ...cfg };
    const scheme = r.scheme === 3 ? 3 : 2;
    let n = 0;
    for (let day = 1; day <= cutoffDay; day += 1) {
      if (isWork(day, r.site)) n += workProgress(`${month}-${pad(day)}`, nowWib, scheme, full);
    }
    return n;
  };
  const targetBy = new Map((planning.data?.lines ?? []).map((t) => [t.line_code, t]));
  const data: MRow[] = (lines.data ?? [])
    .filter((l) => sites[l.location] === 'ok')
    .map((l) => {
      const daily = new Map(
        (metrics.data?.rows ?? []).filter((r) => r.line === l.line_code && r.date).map((r) => [Number(r.date?.slice(8)), r]),
      );
      const t = targetBy.get(l.line_code);
      const monthly = t ? Number(t.target) : null; // Number(): tahan terhadap target yang datang sebagai string
      const days = t ? t.work_days : elapsedWork(nDays, l.location);
      const dailyTarget = monthly !== null && days ? monthly / days : null;
      const actualList = [...daily.values()].filter((r) => r.reports > 0);
      const actual = actualList.length ? actualList.reduce((a, r) => a + r.actual, 0) : null;
      const toDate = dailyTarget !== null ? dailyTarget * workedDays({ site: l.location, scheme: l.shift_scheme }) : null;
      return {
        line: l.line_code,
        site: l.location,
        product: l.series,
        scheme: l.shift_scheme,
        monthly,
        days,
        dailyTarget,
        actual,
        toDate,
        gap: actual !== null && toDate !== null ? actual - toDate : null,
        daily,
      };
    });
  const planned = (r: MRow): boolean => isPlanned(r);
  const gapFor = (r: MRow): number | null => (planned(r) ? r.gap : null);
  const band = (a: number | null, t: number | null): string => achievementBand(ratio(a, t), kpi);
  const dailyOutput = (r: MRow, day: number): number | null => {
    const m = r.daily.get(day);
    return day <= cutoffDay && m && m.reports > 0 ? m.actual : null;
  };
  const dayTarget = (r: MRow, day: number): number | null => {
    if (!isWork(day, r.site)) return 0;
    if (r.dailyTarget !== null) return r.dailyTarget;
    const p = r.daily.get(day)?.plan;
    return p && p > 0 ? p : null;
  };
  const dayClass = (r: MRow, day: number): string => {
    if (!isWork(day, r.site)) return 'off';
    const q = dailyOutput(r, day);
    if (q === null) return 'missing';
    return band(q, dayTarget(r, day));
  };
  const dayInfo = (r: MRow, day: number): NoOutputDay => ({
    isWorkDay: isWork(day, r.site),
    day: `${month}-${pad(day)}`,
    today,
    target: dayTarget(r, day),
    output: dailyOutput(r, day),
  });
  const noteOf = (r: MRow, day: number): LineNote | undefined => noteMap.get(`${r.line}|${month}-${pad(day)}`);
  const pendingOf = (r: MRow, day: number): boolean => noOutputReasonPending(dayInfo(r, day), noteOf(r, day) !== undefined);
  const pendingCount = (r: MRow): number => {
    let n = 0;
    for (let day = 1; day <= cutoffDay; day += 1) if (pendingOf(r, day)) n += 1;
    return n;
  };
  // Line tanpa target dan tanpa output sama sekali bulan ini → cukup ditandai "Tidak ada plan".
  const isIdle = (r: MRow): boolean =>
    r.monthly === null && r.dailyTarget === null && (r.actual ?? 0) === 0 && [...r.daily.values()].every((m) => !(m.plan > 0));

  const locationRows = data.filter((r) => state.location === 'all' || r.site === state.location);
  let rows = locationRows.filter((r) => {
    if (state.hideIdle && isIdle(r)) return false;
    if (state.status === 'unplanned') return r.monthly === null;
    if (state.status === 'no-reason') return pendingCount(r) > 0;
    if (state.status === '') return true;
    return band(r.actual, planned(r) ? r.toDate : null) === state.status;
  });
  if (state.sort !== 'source') {
    rows = [...rows].sort((a, b) => {
      if (state.sort === 'line') return state.order * a.line.localeCompare(b.line, 'id', { numeric: true });
      const x = gapFor(a);
      const y = gapFor(b);
      if (x === null) return y === null ? 0 : 1;
      if (y === null) return -1;
      return state.order * (x - y);
    });
  }
  const selected = rows.find((r) => r.line === state.line) ?? null;

  const summarize = (list: readonly MRow[]) =>
    summarizeRows(
      list.map((r) => ({ ...r, gap: gapFor(r) })),
      { cutoffDay, workedDays, dailyOutput },
    );
  const total = summarize(data);
  const monthlySum = data.map((r) => r.monthly).filter((x): x is number => x !== null);
  const totalBand = band(total.actual, total.plan);
  const progress = total.plan && total.actual !== null ? Math.max(0, Math.min(100, (total.actual / total.plan) * 100)) : null;
  const cards: [string, string, string, string, string, string][] = [
    [
      'target',
      'Target Bulanan',
      fmt(monthlySum.length ? monthlySum.reduce((a, b) => a + b, 0) : null),
      'pcs',
      '',
      `Target untuk seluruh bulan ${MON[Number(month.slice(5)) - 1] ?? ''}`,
    ],
    ['box', 'Actual', fmt(total.actual), 'pcs', '', 'Total output seluruh line s/d tanggal batas data'],
    [
      'calendar',
      `Target s/d ${cutoffDay} ${mon}`,
      fmt(total.plan),
      'pcs',
      '',
      'Target berjalan: hari ini naik bertahap sesuai jam shift lokasi',
    ],
    ['gap', 'Gap', signed(total.gap), 'pcs', grade(total.gap), 'Actual dikurangi target berjalan'],
    ['trophy', 'Achievement', pct(total.actual, total.plan), '', totalBand, 'Actual dibagi target berjalan'],
  ];

  const ds = Array.from({ length: Math.min(7, nDays + 1 - state.start) }, (_, i) => state.start + i);
  const combined = state.location === 'all';
  const header = ['Line', 'Series', 'Shift', 'Hari kerja', 'Target bln', 'Target/hari', 'Actual', 'Target s/d', 'Gap', 'Achv.'];

  useEffect(() => {
    document.body.classList.toggle('monitoring-meeting', state.meeting);
    return () => document.body.classList.remove('monitoring-meeting');
  }, [state.meeting]);
  useEffect(() => {
    if (!state.meeting) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !calRef.current?.open) set({ meeting: false });
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [state.meeting]);

  const pickLine = (line: string, day?: number): void => {
    set({ line, tab: defaultTab as 'loss' | 'output', shift: 0, lossCategory: '', ...(day ? { day } : {}) });
    const target = shadow?.getElementById('investigasi');
    if (target && (innerWidth < 800 || target.getBoundingClientRect().top > innerHeight - 120)) target.scrollIntoView({ block: 'start' });
  };

  const inScope = (r: MRow): boolean => me?.locations.includes(r.site) ?? false;
  const canEditRow = (r: MRow): boolean => can('linenote.edit') && inScope(r);
  const canDeleteRow = (r: MRow): boolean => can('linenote.delete') && inScope(r);
  // Popup terbuka bila sel punya alasan (lihat/ubah) atau akun boleh mengisi dan hari itu memang perlu alasan.
  const opensReason = (r: MRow, d: number): boolean => noteOf(r, d) !== undefined || (canEditRow(r) && needsNoOutputReason(dayInfo(r, d)));
  const openReason = (r: MRow, d: number): void => {
    setTip(null);
    setReasonTarget({ line: r.line, day: d });
    if (!reasonDlg.current?.open) reasonDlg.current?.showModal();
  };
  const closeReason = (): void => reasonDlg.current?.close();
  const showTip = (e: React.SyntheticEvent<HTMLElement>, r: MRow, d: number): void => {
    const n = noteOf(r, d);
    const pending = pendingOf(r, d);
    if (!n && !pending) return;
    setTip({
      anchor: e.currentTarget,
      title: n ? noOutputReasonLabel(n.reason, reasons) : 'Alasan belum diisi',
      body: n?.note ?? '',
      foot: n
        ? `${n.updated_by ? `Diisi oleh ${n.updated_by} · ` : ''}${canEditRow(r) ? 'klik untuk ubah' : 'klik untuk lihat'}`
        : canEditRow(r)
          ? 'Klik untuk mengisi alasan'
          : 'Belum ada alasan untuk hari ini',
    });
  };

  const selInfo = selected ? dayInfo(selected, state.day) : null;
  const selNote = selected ? noteOf(selected, state.day) : undefined;
  // Ringkasan alasan di panel Investigasi; form lengkapnya ada di popup.
  const reasonBox =
    selected && selInfo && (needsNoOutputReason(selInfo) || selNote) ? (
      <section
        className="subpanel reason-strip"
        id="reason-strip"
        aria-label="Kenapa tidak jalan?"
        data-pending={noOutputReasonPending(selInfo, selNote !== undefined) ? '' : undefined}
      >
        <div>
          <h3>Kenapa tidak jalan?</h3>
          <p>
            {selNote ? (
              <>
                <b>{noOutputReasonLabel(selNote.reason, reasons)}</b>
                {selNote.note ? ` — ${selNote.note}` : ''}
              </>
            ) : (
              'Target ada tetapi tidak ada output. Alasan belum diisi.'
            )}
          </p>
        </div>
        {selNote || canEditRow(selected) ? (
          <button type="button" className="btn" id="reason-open" onClick={() => openReason(selected, state.day)}>
            {selNote ? (canEditRow(selected) ? 'Ubah alasan' : 'Lihat alasan') : 'Isi alasan'}
          </button>
        ) : null}
      </section>
    ) : null;
  const dlgRow = reasonTarget ? (data.find((r) => r.line === reasonTarget.line) ?? null) : null;
  const dlgInfo = dlgRow && reasonTarget ? dayInfo(dlgRow, reasonTarget.day) : null;
  const dlgNote = dlgRow && reasonTarget ? noteOf(dlgRow, reasonTarget.day) : undefined;
  const dlgLabel = reasonTarget ? `${reasonTarget.day} ${MON[Number(month.slice(5)) - 1] ?? ''}` : '';

  const siteTotals = visible.map((s) => ({ site: s, ...summarize(data.filter((r) => r.site === s)) }));
  const attainment = (a: number | null, p: number | null): number => (p && a !== null ? Math.max(0, a / p) : 0);
  const maxAtt = Math.max(1.25, ...siteTotals.map((t) => attainment(t.actual, t.plan)));
  const scale = (v: number): string => `${((v / maxAtt) * 100).toFixed(3)}%`;
  const kcell = (label: string, value: ReactNode, style = ''): ReactNode => (
    <td role="cell" className={style}>
      <span className="site-kpi-label" aria-hidden="true">
        {label}
      </span>
      {value}
    </td>
  );
  const output = (v: number | null): ReactNode =>
    v === null ? (
      '—'
    ) : (
      <>
        {fmt(v)} <small>pcs</small>
      </>
    );

  const content = (
    <>
      <style>{templateCss}</style>
      <div className="wrap">
        <div className="top">
          <div className="cutoff">
            Data sampai <b id="cutoff">{`${cutoffDay} ${MON[Number(month.slice(5)) - 1] ?? ''} ${month.slice(0, 4)}`}</b>
          </div>
          <div className="actions">
            <span className="snapshot">Data i-Reporter</span>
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
          </div>
        </div>
        <section className="scope-summary" aria-labelledby="summary-heading">
          <h2 className="summary-heading" id="summary-heading">
            {multi ? 'Ringkasan Semua Lokasi' : 'Ringkasan Produksi'}
          </h2>
          <div className="kpis" id="kpis">
            {cards.map(([name, label, value, unit, color, hint]) => (
              <article className="kpi" data-metric={name} data-tip={hint} key={name}>
                <div className="kpi-label">{label}</div>
                <div className="metric-inline">
                  <strong className={`kpi-value ${color}`}>{value}</strong>
                  {unit && value !== '—' ? (
                    <>
                      {' '}
                      <small className="kpi-unit">{unit}</small>
                    </>
                  ) : null}
                  {name === 'trophy' && progress !== null ? (
                    <>
                      {' '}
                      <AchievementCaption band={totalBand as 'ach-red'} label={achievementLabel(ratio(total.actual, total.plan), kpi)} />
                    </>
                  ) : null}
                </div>
                {name === 'trophy' && progress !== null ? (
                  <progress
                    className={`kpi-meter ${color}`}
                    value={progress}
                    max={100}
                    aria-label="Pencapaian terhadap target berjalan"
                  ></progress>
                ) : null}
              </article>
            ))}
          </div>
        </section>
        {multi && (
          <section className="panel site-kpi-summary" aria-labelledby="site-kpi-title">
            <header className="module-head">
              <h2 id="site-kpi-title">KPI per Lokasi</h2>
              <small className="site-compare-key">Garis target 100%</small>
            </header>
            <div className="site-kpi-scroll" tabIndex={0} role="region" aria-labelledby="site-kpi-title">
              <table className="site-kpi-table" role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    {['Lokasi', 'Output Plan', 'Output Actual', 'Gap', 'Pencapaian output', 'Line di Bawah Target'].map((h) => (
                      <th scope="col" role="columnheader" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody id="site-kpi-rows" role="rowgroup">
                  {siteTotals.map(({ site: s, actual, plan, gap, behind, measured }) => {
                    const text = pct(actual, plan);
                    return (
                      <tr role="row" key={s}>
                        <th scope="row" role="rowheader">
                          {siteName(s)}
                          {sites[s] !== 'ok' ? <small> · {sites[s] === 'on_hold' ? 'On Hold' : 'Menunggu sinkronisasi'}</small> : null}
                        </th>
                        {kcell('Output Plan', output(plan))}
                        {kcell('Output Actual', output(actual))}
                        {kcell(
                          'Gap',
                          <>
                            {signed(gap)}
                            {gap !== null ? <small> pcs</small> : null}
                          </>,
                        )}
                        {kcell(
                          'Pencapaian output',
                          text === '—' ? (
                            <strong>—</strong>
                          ) : (
                            <span className={`site-compare ${band(actual, plan)}`} data-tip={achievementLabel(ratio(actual, plan), kpi)}>
                              <span
                                className="site-compare-track"
                                aria-hidden="true"
                                style={{
                                  ['--target-mark' as string]: scale(1),
                                  ['--actual-progress' as string]: scale(attainment(actual, plan)),
                                }}
                              >
                                <i className="site-compare-fill"></i>
                              </span>
                              <strong>{text}</strong>
                            </span>
                          ),
                        )}
                        {kcell(
                          'Line di Bawah Target',
                          <strong>
                            {measured ? (
                              <>
                                {fmt(behind)} / {fmt(measured)} <small>line</small>
                              </>
                            ) : (
                              '—'
                            )}
                          </strong>,
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
        <section className="panel" id="matrix-panel" aria-labelledby="matrix-title">
          <header className="module-head">
            <div>
              <h2 id="matrix-title">Target vs Actual</h2>
              <p>Pilih tanggal untuk membuka detail shift dan penyebab.</p>
            </div>
            <div className="matrix-tools">
              <label htmlFor="status">Status</label>
              <select id="status" value={state.status} onChange={(e) => set({ status: e.target.value })}>
                <option value="">Semua status</option>
                <option value="ach-red">Di bawah target</option>
                <option value="ach-yellow">Mendekati target</option>
                <option value="ach-green">Tercapai</option>
                <option value="unplanned">Tanpa target</option>
                <option value="no-reason">Alasan belum diisi</option>
              </select>
              <label className="hide-idle" htmlFor="hide-idle">
                <input id="hide-idle" type="checkbox" checked={state.hideIdle} onChange={(e) => set({ hideIdle: e.target.checked })} />
                Sembunyikan line tanpa plan
              </label>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setCalSite(selected?.site ?? visible[0] ?? 'internal');
                  calRef.current?.showModal();
                }}
              >
                <span>
                  <Icon name="calendar" size={16} />
                </span>{' '}
                Kalender
              </button>
            </div>
          </header>
          {multi && (
            <div className="matrix-locations" id="location-tabs" role="tablist" aria-label="Lokasi Target vs Actual">
              {(['all', ...visible] as string[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  className="location-tab"
                  id={`location-tab-${id}`}
                  role="tab"
                  data-location={id}
                  aria-controls="location-table"
                  aria-selected={state.location === id}
                  tabIndex={state.location === id ? 0 : -1}
                  onClick={() => set({ location: id, line: '', shift: 0 })}
                >
                  {id === 'all' ? 'Semua Lokasi' : siteName(id)}
                </button>
              ))}
            </div>
          )}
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
                    {header.map((t, i) => {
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
                    rows.map((r) => {
                      const active = r.line === state.line;
                      return (
                        <tr id={`row-${r.line}`} key={r.line} className={active ? 'selected' : ''}>
                          <td>
                            <button
                              type="button"
                              className="line-pick"
                              data-line={r.line}
                              aria-pressed={active}
                              onClick={() => pickLine(r.line)}
                            >
                              {r.line}
                              {combined ? <small className="line-site">{siteName(r.site)}</small> : null}
                            </button>
                            {isIdle(r) ? (
                              <small className="line-note idle" data-tip="Tidak ada target dan tidak ada output bulan ini">
                                Tidak ada plan
                              </small>
                            ) : (
                              ((n) =>
                                n > 0 ? (
                                  <small
                                    className="line-note pending"
                                    data-tip={`${n} hari ada target tetapi tanpa output dan belum diberi alasan`}
                                  >
                                    Belum diisi · {n}
                                  </small>
                                ) : null)(pendingCount(r))
                            )}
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
                              {pct(r.actual, planned(r) ? r.toDate : null)}
                            </strong>
                          </td>
                          {ds.map((d, i) => {
                            const q = dailyOutput(r, d);
                            const cls = dayClass(r, d);
                            const chosen = active && d === state.day;
                            const cellNote = noteOf(r, d);
                            const cellPending = pendingOf(r, d);
                            const reasonText = cellNote
                              ? `${noOutputReasonLabel(cellNote.reason, reasons)}${cellNote.note ? ` — ${cellNote.note}` : ''}`
                              : undefined;
                            return (
                              <td key={d} className={i === 0 ? 'group-divider' : ''}>
                                <button
                                  type="button"
                                  className={`cell-pick ${cls}${chosen ? ' chosen' : ''}`}
                                  data-line={r.line}
                                  data-day={d}
                                  aria-pressed={chosen}
                                  aria-label={`${r.line}, ${d} ${MON[Number(month.slice(5)) - 1] ?? ''}, ${q === null ? 'belum ada output tercatat' : `${fmt(q)} pcs`}${cellNote ? `, alasan: ${reasonText}` : cellPending ? ', alasan belum diisi' : ''}`}
                                  aria-describedby={
                                    tip?.anchor.dataset.line === r.line && tip?.anchor.dataset.day === String(d)
                                      ? 'monitoring-cell-tip'
                                      : undefined
                                  }
                                  onMouseEnter={(e) => showTip(e, r, d)}
                                  onMouseLeave={() => setTip(null)}
                                  onFocus={(e) => showTip(e, r, d)}
                                  onBlur={() => setTip(null)}
                                  onClick={() => {
                                    pickLine(r.line, d);
                                    if (opensReason(r, d)) openReason(r, d);
                                  }}
                                >
                                  {fmt(q)}
                                  {cellNote ? (
                                    <i className="nd filled" aria-hidden="true" />
                                  ) : cellPending ? (
                                    <i className="nd pending" aria-hidden="true" />
                                  ) : null}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={10 + ds.length} className="empty">
                        {state.location !== 'all' && sites[state.location] === 'on_hold'
                          ? 'Lokasi ini On Hold — data subcont belum tersambung.'
                          : lines.loading || metrics.loading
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
                      const v = rows.map((r) => dailyOutput(r, d)).filter((x): x is number => x !== null);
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
        <Detail
          row={selected}
          state={state}
          set={set}
          month={month}
          cutoffDay={cutoffDay}
          nDays={nDays}
          reports={reports.data ?? []}
          events={events.data?.events ?? []}
          rejects={rejects.data ?? []}
          dailyOutput={dailyOutput}
          dayTarget={dayTarget}
          band={band}
          isWork={(d) => isWork(d, selected?.site)}
          loading={reports.loading}
          reasonBox={reasonBox}
        />
        <p className="footer">Sumber: laporan i-Reporter (ConMas) · target line dari Settings → Target Produksi.</p>
      </div>
      {tip ? (
        <div className="cell-tip" ref={tipRef} id="monitoring-cell-tip" role="tooltip">
          <b>{tip.title}</b>
          {tip.body ? <span>{tip.body}</span> : null}
          <small>{tip.foot}</small>
        </div>
      ) : null}
      <dialog
        className="dialog reason-dialog"
        id="reason-dialog"
        aria-labelledby="reason-title"
        ref={reasonDlg}
        onClose={() => setReasonTarget(null)}
      >
        {dlgRow && dlgInfo ? (
          <>
            <div className="dialog-head">
              <h2 id="reason-title">
                Kenapa tidak jalan? <span className="context-pill">{dlgRow.line}</span> · {dlgLabel}
              </h2>
              <button type="button" className="btn icon-btn" aria-label="Tutup" onClick={closeReason}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="dialog-inner">
              <NoOutputReasonBox
                key={`${dlgRow.line}|${dlgInfo.day}`}
                line={dlgRow.line}
                day={dlgInfo.day}
                dayLabel={dlgLabel}
                existing={dlgNote ?? null}
                reasons={reasons}
                canEdit={canEditRow(dlgRow)}
                canDelete={canDeleteRow(dlgRow)}
                pending={noOutputReasonPending(dlgInfo, dlgNote !== undefined)}
                needed={needsNoOutputReason(dlgInfo)}
                onSaved={() => {
                  notes.reload();
                  closeReason();
                }}
                onConflict={notes.reload}
              />
            </div>
          </>
        ) : null}
      </dialog>
      <dialog className="dialog" id="calendar" aria-labelledby="calendar-title" ref={calRef}>
        <div className="dialog-head">
          <h2 id="calendar-title">
            Kalender Kerja · {MON[Number(month.slice(5)) - 1]} {month.slice(0, 4)}
          </h2>
          <form method="dialog">
            <button className="btn icon-btn" aria-label="Tutup kalender">
              <Icon name="close" size={16} />
            </button>
          </form>
        </div>
        <div className="dialog-inner">
          {multi && (
            <label className="calendar-site">
              Lokasi{' '}
              <select id="calendar-location" value={calSite} onChange={(e) => setCalSite(e.target.value)}>
                {visible.map((s) => (
                  <option key={s} value={s}>
                    {siteName(s)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="calendar" id="calendar-body">
            <table>
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: nDays }, (_, i) => i + 1).map((d) => (
                  <tr key={d}>
                    <th scope="row">
                      {d} {MON[Number(month.slice(5)) - 1]}
                    </th>
                    <td className={isWork(d) ? 'on' : 'off'}>{isWork(d) ? 'Masuk' : 'Libur'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="notice">Kalender kerja lokasi dari Settings → Shift &amp; Kalender (Executive → Kalender Kerja).</p>
        </div>
      </dialog>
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

interface DetailProps {
  readonly row: MRow | null;
  readonly state: {
    line: string;
    day: number;
    tab: 'loss' | 'output';
    shift: number;
    lossCategory: string;
    lossMetric: 'minutes' | 'count';
  };
  readonly set: (p: Partial<DetailProps['state']>) => void;
  readonly month: string;
  readonly cutoffDay: number;
  readonly nDays: number;
  readonly reports: readonly Report[];
  readonly events: readonly StopEvent[];
  readonly rejects: readonly RejectItem[];
  readonly dailyOutput: (r: MRow, d: number) => number | null;
  readonly dayTarget: (r: MRow, d: number) => number | null;
  readonly band: (a: number | null, t: number | null) => string;
  readonly isWork: (d: number) => boolean;
  readonly loading: boolean;
  readonly reasonBox: ReactNode;
}

function Detail({
  row,
  state,
  set,
  month,
  cutoffDay,
  nDays,
  reports,
  events,
  rejects,
  dailyOutput,
  dayTarget,
  band,
  isWork,
  loading,
  reasonBox,
}: DetailProps) {
  const monthName = MON[Number(month.slice(5)) - 1] ?? '';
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
  const day = state.day;
  const sorted = [...reports].sort((a, b) => (a.shift ?? 0) - (b.shift ?? 0));
  const selected = sorted.filter((r) => !state.shift || r.shift === state.shift);
  const shifts = [...new Set(sorted.map((r) => r.shift ?? 0))];
  const actual = dailyOutput(row, day);
  const dayLabel = `${day} ${monthName} ${month.slice(0, 4)}`;
  const sumOf = (list: readonly Report[], f: (r: Report) => number | null): number | null => {
    const v = list.map(f).filter((x): x is number => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) : null;
  };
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
  const chart = (
    <>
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
    </>
  );
  const shiftPanel = (
    <>
      <div className="subhead">
        <h3>Output per Shift</h3>
        {state.shift ? (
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
                  aria-pressed={state.shift === n}
                  onClick={() => set({ shift: state.shift === n ? 0 : n })}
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
        <p>{loading ? 'Memuat…' : day > cutoffDay ? 'Tanggal ini melewati batas data.' : 'Belum ada laporan shift di tanggal ini.'}</p>
      )}
    </>
  );
  const evs = events.filter((e) => !state.shift || Number(/Shift\s*(\d)/.exec(e.shift ?? '')?.[1] ?? 0) === state.shift);
  const totals = LOSS_CATS.map(([name, i]) => ({
    name,
    minutes: sumOf(selected, (r) => r.categories[i] ?? null),
    count: selected.length ? evs.filter((e) => e.kategori === name).length : null,
  }));
  const topCount = Math.max(0, ...totals.map((t) => t.count ?? 0));
  const leaders = topCount ? totals.filter((t) => t.count === topCount).map((t) => t.name) : [];
  const metric = evs.length && state.lossMetric === 'count' ? 'count' : 'minutes';
  const lvalue = (t: { readonly minutes: number | null; readonly count: number | null }): number =>
    metric === 'count' ? (t.count ?? 0) : (t.minutes ?? 0);
  const lmax = Math.max(1, ...totals.map(lvalue));
  const ltotal = totals.reduce((a, t) => a + lvalue(t), 0);
  // Urut dari yang terbesar menurut metrik terpilih (seri tetap berurutan seperti LOSS_CATS) agar penyebab utama langsung terlihat.
  const ranked = [...totals].sort((a, b) => lvalue(b) - lvalue(a));
  const sumMinutes = sumOf(selected, (r) => r.categories.reduce<number>((a, c) => a + (c ?? 0), 0));
  const countTotal = selected.length ? evs.length : null;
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
  const chosen = state.lossCategory;
  const matching = evs.filter((e) => !chosen || e.kategori === chosen);
  // Cycle Time dihitung PER SHIFT (Shift 1 dan Shift 2 tidak pernah digabung); filter shift ikut berlaku lewat `selected`.
  const ctShifts = [...new Set(selected.map((r) => r.shift ?? 0))]
    .sort((a, b) => a - b)
    .map((n) => ({
      n,
      ct: summarizeCycleTime(
        selected
          .filter((r) => (r.shift ?? 0) === n)
          .flatMap((r) => r.items.map(([name, , , qty, swi, actual]) => ({ name, qty, swi, actual }))),
      ),
    }));
  const rejectTotal = rejects.reduce((a, r) => a + r.qty, 0);
  const rejectMax = Math.max(1, ...rejects.map((r) => r.qty));
  const loss = (
    <section className="subpanel detail-table">
      <div className="subhead">
        <h3>Breakdown &amp; Penyebab</h3>
        <div className="detail-actions">
          <span className="badge">{state.shift ? `Shift ${state.shift}` : 'Semua shift'}</span>
          <a className="btn" href={`#stoptime-${row.site}`}>
            Lihat Stoptime
          </a>
        </div>
      </div>
      <div className="loss-summary">
        {(
          [
            ['Availability Loss', 'availability_loss'],
            ['Quality Loss', 'quality_loss'],
            ['Performance Loss', 'performance_loss'],
          ] as const
        ).map(([label, key]) => (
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
          const detail = ct
            ? ct.slots.map((x) => `${x.name ?? 'Produk'}: SWI ${fmt(x.swi)} → Actual ${fmt(x.actual)} detik (qty ${fmt(x.qty)})`).join('\n')
            : '';
          return (
            <div
              className="ct-card"
              data-shift={n}
              key={n}
              data-tip={ct && ct.slots.length > 1 ? `Rata-rata berbobot qty ${ct.slots.length} produk\n${detail}` : detail || undefined}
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
                          <small>{ltotal > 0 ? `${Math.round((v / ltotal) * 100)}%` : '—'}</small>
                        </span>
                        <span className="loss-track" aria-hidden="true">
                          <i style={{ width: `${Math.max(0, (v / lmax) * 100)}%` }}></i>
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
                          <i
                            style={{
                              width: `${Math.max(0, ((e.minute ?? 0) / Math.max(1, ...matching.map((m) => m.minute ?? 0))) * 100)}%`,
                            }}
                          ></i>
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
            <p>{selected.length ? 'Tidak ada durasi tercatat untuk pilihan ini.' : 'Belum ada laporan shift pada tanggal ini.'}</p>
          )}
        </div>
      </div>
      <div className="loss-panel reject-panel" data-reject-breakdown>
        <div className="subhead">
          <h4>Breakdown Reject</h4>
          <span className="badge">{dayLabel}</span>
        </div>
        {rejects.length ? (
          <table>
            <thead>
              <tr>
                <th>Jenis defect</th>
                <th className="num">Qty</th>
                <th className="num">Porsi</th>
              </tr>
            </thead>
            <tbody>
              {rejects.map(({ name, qty }) => (
                <tr key={name}>
                  <td>
                    <span className="loss-name">{name}</span>
                    <span className="loss-track" aria-hidden="true">
                      <i style={{ width: `${Math.max(0, (qty / rejectMax) * 100)}%` }}></i>
                    </span>
                  </td>
                  <td className="num">{fmt(qty)} pcs</td>
                  <td className="num">{rejectTotal > 0 ? `${oneDecimal.format((qty / rejectTotal) * 100)}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total reject</th>
                <td className="num">{fmt(rejectTotal)} pcs</td>
                <td className="num">{rejectTotal > 0 ? '100%' : '—'}</td>
              </tr>
            </tfoot>
          </table>
        ) : (
          <p>{loading ? 'Memuat…' : 'Tidak ada reject tercatat pada tanggal ini.'}</p>
        )}
      </div>
    </section>
  );
  const totalShift = sumOf(sorted, (r) => r.actual);
  const difference = totalShift !== null && actual !== null && Math.abs(totalShift - actual) > 0.001;
  const outputPanel = (
    <section className="subpanel detail-table">
      <div className="subhead">
        <h3>Produk dalam Laporan {state.shift ? `Shift ${state.shift}` : 'Shift'}</h3>
        <span className="badge">{dayLabel}</span>
      </div>
      {selected.length ? (
        <>
          <div className="hscroll">
            <table>
              <thead>
                <tr>
                  <th>Shift</th>
                  <th>Produk</th>
                  <th>CL No.</th>
                  <th>MO No.</th>
                  <th>QTY slot</th>
                  <th>Actual laporan</th>
                </tr>
              </thead>
              <tbody>
                {selected.flatMap((r, ri) =>
                  r.items.length
                    ? r.items.map(([name, cl, mo, qty], i) => (
                        <tr key={`${ri}-${i}`}>
                          <td>Shift {r.shift ?? '—'}</td>
                          <td>
                            <b>{name ?? '—'}</b>
                          </td>
                          <td>{cl ?? '—'}</td>
                          <td>{mo ?? '—'}</td>
                          <td>{fmt(qty)}</td>
                          <td>{i === 0 ? fmt(r.actual) : '—'}</td>
                        </tr>
                      ))
                    : [
                        <tr key={`${ri}-e`}>
                          <td>Shift {r.shift ?? '—'}</td>
                          <td colSpan={4}>Detail produk kosong</td>
                          <td>{fmt(r.actual)}</td>
                        </tr>,
                      ],
                )}
              </tbody>
            </table>
          </div>
          <p>Actual ditampilkan sekali per laporan shift. QTY slot adalah nilai masing-masing slot produk di laporan.</p>
        </>
      ) : (
        <p>Tidak ada detail produk untuk tanggal ini.</p>
      )}
      {difference ? (
        <div className="notice">
          Total laporan shift {fmt(totalShift)} pcs, matriks {fmt(actual)} pcs. Perlu cek cakupan laporan.
        </div>
      ) : null}
    </section>
  );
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
        {reasonBox}
        <section className="subpanel">{chart}</section>
        <section className="subpanel">{shiftPanel}</section>
        {state.tab === 'loss' ? loss : outputPanel}
      </div>
    </section>
  );
}

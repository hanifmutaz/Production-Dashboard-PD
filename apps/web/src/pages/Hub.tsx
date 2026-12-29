import { RouteLink } from '../components/RouteLink';
import { Skeleton } from '../components/DashboardUI';
import { combineProduction, productionKpi } from '@v3/shared';
// Port V.hub + hubDaily/hubMonthly/hubK/hubT/hubLocationCharts mockup → data API.
import { useState, type ReactNode } from 'react';
import type { SummaryTotals } from '@v3/shared';
import { AchievementValue, Chp, Kp2, Lgd, PageLead, Sec, SiteLegend, M4, shareText, useBand } from '../components/common';
import { HubTrend, outputSeries } from '../components/HubTrend';
import { DayPicker, RangePicker, rangeLabel } from '../components/Picker';
import { achievementLabel } from '../lib/achievement';
import { Icon } from '../lib/icons';
import { useAuth } from '../lib/auth';
import { addD, dayList, MIN_D, presetRange, type Range } from '../lib/dates';
import { fd, fmt, P } from '../lib/format';
import { useConfig } from '../lib/kpi';
import { visibleSites, siteName, SITE_INFO } from '../lib/sites';
import { useApi } from '../lib/useApi';

type Summary = SummaryTotals & { readonly hasData: boolean };
interface Trend {
  readonly days: readonly { readonly date: string; readonly actual: number; readonly holiday?: boolean; readonly hasData: boolean }[];
}

interface Row {
  readonly site: string;
  readonly ok: boolean;
  readonly status: string;
  readonly s: Summary | null;
}

const pctOf = (a: number, p: number): number | null => (p > 0 ? (a / p) * 100 : null);

function HubKpis({ rows }: { readonly rows: readonly Row[] }) {
  const band = useBand();
  const matched = rows.filter((r) => r.s);
  const sum = (f: (s: Summary) => number): number => matched.reduce((a, r) => a + (r.s ? f(r.s) : 0), 0);
  const plan = sum((s) => s.output_plan);
  const actual = sum((s) => s.output_actual);
  const pct = pctOf(actual, plan);
  const rej = sum((s) => s.qty_reject);
  const ppm = actual > 0 ? Math.round((rej / actual) * 1e6) : null;
  const bases = matched.flatMap((r) => r.s?.basis ?? []);
  const rates = productionKpi(combineProduction(bases));
  const has = matched.length > 0;
  return (
    <div className="kpis hub-kpis">
      <Kp2 l="Output plan" v={has ? fmt(plan) : '—'} d="pcs" tone="" />
      <Kp2 l="Output actual" v={has ? fmt(actual) : '—'} d="pcs" tone="" />
      <Kp2 l="Pencapaian output" v={<AchievementValue value={pct} />} d={achievementLabel(pct)} tone={band(pct)} />
      {(['sogo', 'shugyo', 'kikai'] as const).map((key) => (
        <Kp2 key={key} l={key.toUpperCase()} v={bases.length ? P(rates[key]) + '%' : '—'} d="" tone="" />
      ))}
      <Kp2 l="Total stoptime" v={has ? `${fmt(sum((s) => s.stoptime_total))} m` : '—'} d="gabungan lokasi" tone="" />
      <Kp2 l="Reject ppm" v={<AchievementValue value={ppm} metric="ppm" />} d="gabungan lokasi" tone="" />
      <Kp2 l="Deviasi (Plan − Actual)" v={has ? fmt(plan - actual) : '—'} d="pcs" tone={band(pct)} />
    </div>
  );
}

const stopTotal = (rows: readonly Row[]): number => rows.reduce((a, r) => a + (r.s?.stoptime_total ?? 0), 0);

function HubTable({ rows, day }: { readonly rows: readonly Row[]; readonly day: boolean }) {
  const allStop = stopTotal(rows);
  const head = [
    'Lokasi',
    'Status koneksi',
    ...(day ? ['Line aktif'] : []),
    'Output plan',
    'Output actual',
    'Bekidoritsu',
    'Sogo',
    'Shugyo',
    'Kikai',
    'Jumlah reject',
    'Reject ppm',
    'Total stoptime',
    '% Stoptime',
    'OEE',
  ];
  const isNew = (h: string): boolean => /Sogo|Shugyo|ppm/.test(h);
  return (
    <table>
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h}>
              {h}
              {isNew(h) ? <span className="nw">BARU</span> : null}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ site, ok, s, status }) => {
          const rates = s?.basis ? productionKpi(s.basis) : null;
          const cells: ReactNode[] = [
            <>
              <span className="dot" style={{ background: SITE_INFO[site as 'internal'].color }}></span>
              <RouteLink className="hub-location" to={`master-${site}`}>
                {siteName(site)}
              </RouteLink>
            </>,
            ok ? <Chp t="Terhubung" tone="ok" /> : status === 'on_hold' ? 'On Hold' : 'Menunggu sinkronisasi',
          ];
          if (day) cells.push(s ? `${s.lines_running}/${s.lines_total}` : '—');
          cells.push(
            s ? fmt(s.output_plan) : '—',
            s ? fmt(s.output_actual) : '—',
            <AchievementValue value={rates?.bekidoritsu ?? null} />,
            ...(['sogo', 'shugyo', 'kikai'] as const).map((key) => (rates ? P(rates[key]) + '%' : '—')),
            s ? fmt(s.qty_reject) : '—',
            <AchievementValue value={s?.reject_ppm ?? null} metric="ppm" />,
            s ? `${fmt(s.stoptime_total)} m` : '—',
            s ? shareText(s.stoptime_total, allStop) : '—',
            <AchievementValue value={s?.oee ?? null} metric="oee" />,
          );
          return (
            <tr key={site}>
              {cells.map((c, i) => (
                <td key={i}>{c}</td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function LocationCharts({
  rows,
  days,
  trend,
  label,
}: {
  readonly rows: readonly Row[];
  readonly days: readonly string[];
  readonly trend: Record<string, Trend | null>;
  readonly label: string;
}) {
  const band = useBand();
  const maxOutput = Math.max(1, ...rows.flatMap((r) => (r.s ? [r.s.output_plan, r.s.output_actual] : [0])));
  const width = (v: number, max: number): number => Math.max(0, Math.min(100, (v / max) * 100));
  const track = (v: number, max: number, cls = '', b = ''): ReactNode => (
    <span className={`hub-comparison-track ${cls} ${b}`} aria-hidden="true">
      <i style={{ width: `${width(v, max)}%` }}></i>
    </span>
  );

  const multi = rows.length > 1;
  const series = rows.map(({ site }) => outputSeries(site, siteName(site), days, trend[site]?.days ?? []));
  const trendLabel = days.length === 1 ? fd(days[0] ?? '') : rangeLabel({ f: days[0] ?? '', t: days.at(-1) ?? '', p: '' });
  return (
    <div className="hub-output-charts" style={multi ? undefined : { gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <section className="card hub-output-trend">
        <h2>{multi ? 'Tren Output Harian per Lokasi' : 'Tren Output Harian'}</h2>
        <div className="sb">{trendLabel} · pcs</div>
        <HubTrend days={days} series={series} />
      </section>
      {multi && (
        <div className="hub-output-side">
          <section className="card">
            <h2>Output Actual vs Plan per Lokasi</h2>
            <div className="sb">{label} · pcs</div>
            {rows.map(({ site, s }) => (
              <div className="hub-comparison" key={site}>
                <span className="hub-comparison-label">{siteName(site)}</span>
                <div>
                  {track(s?.output_plan ?? 0, maxOutput, 'is-plan')}
                  {track(s?.output_actual ?? 0, maxOutput)}
                </div>
                <div className="hub-comparison-values">
                  <small>
                    <span className="sr">Plan </span>
                    {s ? fmt(s.output_plan) : '—'}
                  </small>
                  <strong>
                    <span className="sr">Actual </span>
                    {s ? fmt(s.output_actual) : '—'}
                  </strong>
                </div>
              </div>
            ))}
            <Lgd
              items={[
                ['Plan', 'var(--hub-plan-bar)'],
                ['Actual', 'var(--acc)'],
              ]}
            />
          </section>
          <section className="card">
            <h2>Bekidoritsu per Lokasi</h2>
            <div className="sb">{label}</div>
            {rows.map(({ site, s }) => {
              const p = s?.basis ? productionKpi(s.basis).bekidoritsu : null;
              return (
                <div className="hub-comparison" key={site}>
                  <span className="hub-comparison-label">{siteName(site)}</span>
                  {track(p ?? 0, 105, 'hub-comparison-target', band(p))}
                  <strong className="hub-comparison-values">
                    <AchievementValue value={p} />
                  </strong>
                </div>
              );
            })}
          </section>
        </div>
      )}
    </div>
  );
}

/** Stoptime per lokasi (porsi dari total semua lokasi); klik lokasi → breakdown kategorinya. */
function StopBreakdown({ rows, label }: { readonly rows: readonly Row[]; readonly label: string }) {
  const [picked, setPicked] = useState('');
  const current = rows.find((r) => r.site === picked) ?? rows.find((r) => r.s) ?? rows[0];
  if (!current) return null;
  const total = stopTotal(rows);
  const max = Math.max(0, ...rows.map((r) => r.s?.stoptime_total ?? 0));
  const detail = (
    <RouteLink className="btn" to={`stoptime-${current.site}`} hideWhenBlocked aria-label={`Detail stoptime ${siteName(current.site)}`}>
      <Icon name="clock" size={14} />
      Detail
    </RouteLink>
  );
  return (
    <div className="hub-stop">
      <section className="card">
        <div className="master-loss-head">
          <h2>Stoptime per Lokasi</h2>
        </div>
        <div className="sb">{label} · klik lokasi untuk melihat rinciannya</div>
        {rows.map(({ site, s }) => {
          const value = s?.stoptime_total ?? 0;
          const on = site === current.site;
          return (
            <button type="button" className="hub-stop-row" key={site} aria-pressed={on} onClick={() => setPicked(site)}>
              <span>{siteName(site)}</span>
              <span className="tk" aria-hidden="true">
                <i
                  className={on || (value > 0 && value === max) ? 'is-top' : undefined}
                  style={{ width: `${(value / (max || 1)) * 100}%` }}
                ></i>
              </span>
              <b>{s ? `${fmt(value)} m` : '—'}</b>
              <small>{s ? shareText(value, total) : '—'}</small>
            </button>
          );
        })}
      </section>
      <section className="card" aria-live="polite">
        <div className="master-loss-head">
          <h2>{siteName(current.site)}</h2>
          {detail}
        </div>
        <div className="sb">{label} · porsi tiap kategori</div>
        {current.s ? (
          <M4 values={current.s.stoptime_4m ?? [0, 0, 0, 0, 0]} total={current.s.stoptime_total} />
        ) : (
          <p className="sb">Belum ada data.</p>
        )}
      </section>
    </div>
  );
}

interface AlertRule {
  readonly name: string;
  readonly metric: 'achievement' | 'reject' | 'stop';
  readonly site?: string;
  readonly threshold: number;
  readonly active: boolean;
}

export function currentAlerts(rules: readonly AlertRule[], rows: readonly Row[]) {
  return rules
    .filter((r) => r.active)
    .flatMap((rule) =>
      rows
        .filter((row) => row.s && (!rule.site || rule.site === row.site))
        .flatMap((row) => {
          const s = row.s as Summary;
          const value = { achievement: pctOf(s.output_actual, s.output_plan), reject: s.reject_ppm, stop: s.stoptime_total }[rule.metric];
          const hit =
            value !== null && Number.isFinite(value) && (rule.metric === 'achievement' ? value < rule.threshold : value > rule.threshold);
          return hit ? [{ rule, site: row.site, value: value as number }] : [];
        }),
    );
}

function AlertPreview({ rows, date }: { readonly rows: readonly Row[]; readonly date: string }) {
  const { raw } = useConfig();
  const rules = ((raw.get('config.alerts')?.value as { rows?: AlertRule[] } | undefined)?.rows ?? []) as AlertRule[];
  const alerts = currentAlerts(rules, rows);
  if (!alerts.length) return null;
  return (
    <section className="settings-card">
      <header>
        <h3>Peringatan · {fd(date)}</h3>
      </header>
      <p className="settings-help">{alerts.length} peringatan.</p>
      <ul className="settings-alerts">
        {alerts.map(({ rule, site, value }) => (
          <li key={`${rule.name}-${site}`}>
            <strong>{rule.name}</strong>
            <span>
              {siteName(site)} · {fmt(value)}
              {rule.metric === 'achievement' ? '%' : rule.metric === 'reject' ? ' ppm' : ' menit'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Hub() {
  const { me } = useAuth();
  const today = me?.today ?? '';
  const { raw } = useConfig();
  const initialTab = (raw.get('config.display')?.value as { hub?: string } | undefined)?.hub === 'monthly' ? 'monthly' : 'daily';
  const [period, setPeriod] = useState<'daily' | 'monthly'>(initialTab);
  const [day, setDay] = useState(today);
  const [rng, setRng] = useState<Range>(() => presetRange('mtd', today));
  const start = period === 'daily' ? day : rng.f;
  const end = period === 'daily' ? day : rng.t;
  const trendFrom = period === 'daily' ? (addD(day, -6) < MIN_D ? MIN_D : addD(day, -6)) : rng.f;
  const refreshKey = me?.kind === 'device' ? me.now : undefined;
  const { sites } = useConfig();
  const sums = `/api/v3/reporting/summary/range?start=${start}&end=${end}&location=`;
  const trends = `/api/v3/reporting/trend/range?start=${trendFrom}&end=${end}&location=`;
  const summary = useApi<Summary>(sites.internal === 'ok' ? sums + 'internal' : null, refreshKey);
  const sgp = useApi<Summary>(sites.sgp === 'ok' ? sums + 'sgp' : null, refreshKey);
  const systech = useApi<Summary>(sites.systech === 'ok' ? sums + 'systech' : null, refreshKey);
  const internalTrend = useApi<Trend>(sites.internal === 'ok' ? trends + 'internal' : null, refreshKey);
  const sgpTrend = useApi<Trend>(sites.sgp === 'ok' ? trends + 'sgp' : null, refreshKey);
  const systechTrend = useApi<Trend>(sites.systech === 'ok' ? trends + 'systech' : null, refreshKey);
  const trend = { internal: internalTrend.data, sgp: sgpTrend.data, systech: systechTrend.data };
  const visible = visibleSites(me);
  const multi = visible.length > 1;
  const currentSummary = visible[0] === 'sgp' ? sgp : visible[0] === 'systech' ? systech : summary;
  const rows = visible.map((site) => ({
    site,
    status: sites[site] ?? 'unavailable',
    ok: sites[site] === 'ok',
    s: sites[site] === 'ok' ? { internal: summary, sgp, systech }[site].data : null,
  }));
  const label = period === 'daily' ? fd(day) : rangeLabel(rng);
  const tabs: [typeof period, string][] = [
    ['daily', 'Harian'],
    ['monthly', 'Bulanan'],
  ];
  return (
    <div className="page">
      <PageLead note="Data i-Reporter" />
      {(summary.loading || sgp.loading || systech.loading) && !rows.some((r) => r.s) ? (
        <Skeleton rows={4} label="Memuat ringkasan produksi…" />
      ) : null}
      <div className="hub-periods">
        <div className="hub-tabs" role="tablist" aria-label="Periode Master Dashboard">
          {tabs.map(([k, l]) => (
            <button
              key={k}
              type="button"
              className="hub-tab"
              role="tab"
              id={`hub-tab-${k}`}
              data-hub-period={k}
              aria-controls={`hub-panel-${k}`}
              aria-selected={period === k}
              tabIndex={period === k ? 0 : -1}
              onClick={() => setPeriod(k)}
              onKeyDown={(e) => {
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                  e.preventDefault();
                  setPeriod(e.key === 'Home' ? 'daily' : e.key === 'End' ? 'monthly' : period === 'daily' ? 'monthly' : 'daily');
                }
              }}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="hub-period-picker">
          {period === 'daily' ? (
            <DayPicker value={day} today={today} onChange={setDay} />
          ) : (
            <RangePicker value={rng} today={today} onChange={setRng} />
          )}
        </div>
      </div>
      <div className="master-target-note">
        <SiteLegend />
      </div>
      {tabs.map(([k]) => (
        <section className="hub-panel" id={`hub-panel-${k}`} role="tabpanel" aria-labelledby={`hub-tab-${k}`} hidden={period !== k} key={k}>
          {period === k ? (
            <>
              <Sec
                t={k === 'daily' ? 'Kinerja Produksi Harian' : 'Kinerja Produksi Periode'}
                s={multi ? 'akumulasi seluruh lokasi' : siteName(visible[0] ?? '')}
              >
                {currentSummary.error ? (
                  <button className="btn" type="button" onClick={currentSummary.reload}>
                    Muat ulang
                  </button>
                ) : null}
              </Sec>
              {currentSummary.error ? (
                <p className="sb" role="alert">
                  {currentSummary.error}
                </p>
              ) : null}
              <HubKpis rows={rows} />

              <LocationCharts rows={rows} days={dayList(trendFrom, end)} trend={trend} label={label} />
              <StopBreakdown rows={rows} label={label} />
              <div className="card np">
                <div style={{ padding: '16px 18px 6px' }}>
                  <h2>
                    {k === 'daily' ? 'Ringkasan Kinerja Harian' : 'Ringkasan Kinerja Periode'}
                    {multi ? ' per Lokasi' : ''}
                  </h2>
                  <div className="sb" style={{ margin: 0 }}>
                    {label}
                  </div>
                </div>
                <div className="tw">
                  <HubTable rows={rows} day={k === 'daily'} />
                </div>
              </div>
            </>
          ) : null}
        </section>
      ))}
      <AlertPreview rows={rows} date={end} />
    </div>
  );
}

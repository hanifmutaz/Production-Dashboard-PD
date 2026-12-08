import type { ReactNode } from 'react';
import { achievementBand, achievementLabel } from '../../../lib/achievement';
import type { KpiRules } from '../../../lib/kpi';
import { siteName } from '../../../lib/sites';
import type { Summary } from '../../../lib/siteSummary';
import { attainment, fmt, pct, ratio, signed } from '../utils/calculations';

export interface SiteTotal extends Summary {
  readonly site: string;
}

interface Props {
  readonly siteTotals: readonly SiteTotal[];
  /** Status sinkronisasi per lokasi (`ok` | `on_hold` | ...). */
  readonly sites: Readonly<Record<string, string>>;
  readonly kpi: KpiRules;
}

const COLUMNS = ['Lokasi', 'Output Plan', 'Output Actual', 'Gap', 'Pencapaian output', 'Line di Bawah Target'];

const kcell = (label: string, value: ReactNode): ReactNode => (
  <td role="cell">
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

/** Tabel "KPI per Lokasi" (hanya untuk akun yang melihat lebih dari satu lokasi). */
export function SiteKpiSummary({ siteTotals, sites, kpi }: Props) {
  const maxAtt = Math.max(1.25, ...siteTotals.map((t) => attainment(t.actual, t.plan)));
  const scale = (v: number): string => `${((v / maxAtt) * 100).toFixed(3)}%`;
  return (
    <section className="panel site-kpi-summary" aria-labelledby="site-kpi-title">
      <header className="module-head">
        <h2 id="site-kpi-title">KPI per Lokasi</h2>
        <small className="site-compare-key">Garis target 100%</small>
      </header>
      <div className="site-kpi-scroll" tabIndex={0} role="region" aria-labelledby="site-kpi-title">
        <table className="site-kpi-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              {COLUMNS.map((h) => (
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
                      <span
                        className={`site-compare ${achievementBand(ratio(actual, plan), kpi)}`}
                        data-tip={achievementLabel(ratio(actual, plan), kpi)}
                      >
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
  );
}

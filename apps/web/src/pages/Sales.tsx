import { useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import type { SalesGroup } from '@v3/shared';
import { PageLead, Sec, Tcard, Chp } from '../components/common';
import { EmptyState, Skeleton, Toast } from '../components/DashboardUI';
import { LoadError } from '../components/common';
import { DataTable, type Col } from '../components/DataTable';
import { TrendChart, compactNumber, type TrendPoint } from '../components/TrendChart';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { addD, addM, lastOfMonth } from '../lib/dates';
import { MON, fd, pct } from '../lib/format';
import { Icon } from '../lib/icons';
import { money, pcsFmt, unitPrice, useSalesAccess, type Cur, type FxRow, type PriceRow, type SalesReportData } from '../lib/sales';
import { SalesImport } from './SalesImport';
import { siteName } from '../lib/sites';
import { useApi } from '../lib/useApi';
import '../styles/sales.css';

const errText = (e: unknown): string => (e instanceof ApiError ? e.message : 'Terjadi kesalahan. Coba lagi.');
const monthLabel = (ym: string): string => `${MON[Number(ym.slice(5, 7)) - 1] ?? ''} ${ym.slice(0, 4)}`;
const dayShort = (iso: string): string => `${Number(iso.slice(8, 10))} ${(MON[Number(iso.slice(5, 7)) - 1] ?? '').slice(0, 3)}`;
const splitLabel = (label: string): [string, string] => {
  const i = label.indexOf(' · ');
  return i < 0 ? [label, ''] : [label.slice(0, i), label.slice(i + 3)];
};

function Tabs({ tab, onTab }: { readonly tab: 'report' | 'master'; readonly onTab: (t: 'report' | 'master') => void }) {
  return (
    <div className="hub-tabs" role="tablist" aria-label="Bagian Sales">
      {(
        [
          ['report', 'Laporan'],
          ['master', 'Harga & Kurs'],
        ] as const
      ).map(([k, label]) => (
        <button key={k} className="hub-tab" type="button" role="tab" aria-selected={tab === k} onClick={() => onTab(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Kontrol segmen kecil (pilih satu). */
function Seg<T extends string>({
  label,
  value,
  items,
  onPick,
}: {
  readonly label: string;
  readonly value: T | undefined;
  readonly items: readonly (readonly [T, string])[];
  readonly onPick: (v: T) => void;
}) {
  return (
    <div className="hub-tabs sales-seg" role="group" aria-label={label}>
      {items.map(([k, text]) => (
        <button key={k} className="hub-tab" type="button" aria-pressed={value === k} onClick={() => onPick(k)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const valueOf = (g: SalesGroup, cur: Cur): number => (cur === 'JPY' ? g.jpy : g.idr);
const missingOf = (g: SalesGroup, cur: Cur): number => (cur === 'JPY' ? g.jpyMissingPcs : g.idrMissingPcs);
/** Pcs yang benar-benar masuk nilai Sales (punya harga dan kurs). Nol = nilai tidak diketahui, bukan Rp0. */
const countedOf = (g: SalesGroup, cur: Cur): number => g.pricedPcs - missingOf(g, cur);
const salesCell = (g: SalesGroup, cur: Cur): ReactNode =>
  countedOf(g, cur) > 0 ? money(valueOf(g, cur), cur) : <span className="dim0">—</span>;
const numCell = (v: number): ReactNode => (v === 0 ? <span className="dim0">0</span> : pcsFmt(v));

function Bar({ v, max }: { readonly v: number; readonly max: number }) {
  return (
    <span className="cellbar" style={{ '--w': `${max > 0 ? Math.max(2, (v / max) * 100) : 0}%` } as CSSProperties}>
      <b>{pcsFmt(v)}</b>
    </span>
  );
}

function Kpi({
  icon,
  label,
  value,
  note,
  tone,
  primary,
  meter,
}: {
  readonly icon: string;
  readonly label: string;
  readonly value: ReactNode;
  readonly note?: ReactNode;
  readonly tone?: 'wa' | 'bad' | 'ok';
  readonly primary?: boolean;
  readonly meter?: number | null;
}) {
  return (
    <article className={`sales-kpi${primary ? ' primary' : ''}${tone ? ` ${tone}` : ''}`}>
      <div className="sk-head">
        <span className="sk-ic">
          <Icon name={icon} size={16} />
        </span>
        <span className="sk-label">{label}</span>
      </div>
      <div className="kv sk-value">{value}</div>
      {meter !== undefined && meter !== null && (
        <div className="sk-meter" role="img" aria-label={`${pct(meter)} ber-harga`}>
          <i style={{ width: `${Math.max(0, Math.min(100, meter))}%` }} />
        </div>
      )}
      {note ? <div className="sk-note">{note}</div> : null}
    </article>
  );
}

const TIP_PCS =
  'Pcs (pasti)\nOutput yang bisa dipastikan per produk: report satu produk, atau change model yang output per CL-nya terisi di ConMas. Change model tanpa output per CL tidak ikut.';
const TIP_PRICED = 'Pcs ber-harga\nBagian pcs pasti yang produknya punya harga pada tanggal produksi.';
const TIP_UNALLOC =
  'Belum teralokasi\nOutput report change model yang output per CL-nya belum terisi di ConMas (biasanya report lama), jadi tidak ditebak dan tidak masuk Sales.';
const TIP_UNPRICED = 'Harga belum diisi\nPcs yang produknya belum punya harga. Tidak dihitung sebagai Sales (bukan dianggap 0).';
const tipSales = (cur: Cur): string =>
  `Sales (${cur})\nPcs ber-harga × harga per pcs, dikonversi dengan kurs bulan produksi. "—" = belum bisa dihitung.`;

type Breakdown = 'product' | 'line' | 'day' | 'month';
type Metric = 'sales' | 'pcs';

function ReportView({
  location,
  canEdit,
  onOpenMaster,
}: {
  readonly location: string;
  readonly canEdit: boolean;
  readonly onOpenMaster: () => void;
}) {
  const { me } = useAuth();
  const today = me?.today ?? new Date().toISOString().slice(0, 10);
  const [start, setStart] = useState(`${today.slice(0, 7)}-01`);
  const [end, setEnd] = useState(today);
  const [cur, setCur] = useState<Cur>('JPY');
  const [view, setView] = useState<Breakdown>('product');
  const [metricPick, setMetricPick] = useState<Metric | null>(null);
  const valid = start <= end && end <= addD(start, 365);
  const url = valid ? `/api/v3/sales/report?start=${start}&end=${end}&location=${location}` : null;
  const rep = useApi<SalesReportData>(url);
  const d = rep.data;

  const presetRange = (k: 'mtd' | 'lm' | '30d'): readonly [string, string] => {
    if (k === 'mtd') return [`${today.slice(0, 7)}-01`, today];
    if (k === 'lm') {
      const lm = addM(today.slice(0, 7), -1);
      return [`${lm}-01`, lastOfMonth(lm)];
    }
    return [addD(today, -29), today];
  };
  const activePreset = (['mtd', 'lm', '30d'] as const).find((k) => {
    const [s, e] = presetRange(k);
    return s === start && e === end;
  });
  const pickPreset = (k: 'mtd' | 'lm' | '30d'): void => {
    const [s, e] = presetRange(k);
    setStart(s);
    setEnd(e);
  };

  const other: Cur = cur === 'JPY' ? 'IDR' : 'JPY';
  const hasSales = d ? d.daily.some((x) => countedOf(x, cur) > 0) : false;
  const metric: Metric = metricPick ?? (hasSales ? 'sales' : 'pcs');
  // Rentang tanggal penuh (hari tanpa output tampil sebagai celah), bukan hanya hari yang punya baris.
  const days = useMemo(() => {
    if (!d) return [];
    const byKey = new Map(d.daily.map((x) => [x.key, x] as const));
    const out: { key: string; row: SalesGroup | undefined }[] = [];
    for (let k = d.start; k <= d.end && out.length < 400; k = addD(k, 1)) out.push({ key: k, row: byKey.get(k) });
    return out;
  }, [d]);
  const points = useMemo<TrendPoint[]>(
    () =>
      days.map(({ key, row }) => ({
        key,
        label: dayShort(key),
        value: !row ? 0 : metric === 'sales' ? (countedOf(row, cur) > 0 ? valueOf(row, cur) : 0) : row.pcs,
      })),
    [days, metric, cur],
  );

  const toolbar = (
    <section className="sales-bar" aria-label="Filter laporan">
      <div className="sales-range">
        <label className="fld">
          Dari
          <input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} />
        </label>
        <span className="sales-range-sep" aria-hidden="true">
          –
        </span>
        <label className="fld">
          Sampai
          <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
        </label>
      </div>
      <Seg
        label="Rentang cepat"
        value={activePreset}
        items={[
          ['mtd', 'Bulan ini'],
          ['lm', 'Bulan lalu'],
          ['30d', '30 hari'],
        ]}
        onPick={pickPreset}
      />
      <div className="sales-bar-end">
        <Seg
          label="Mata uang tampilan"
          value={cur}
          items={[
            ['JPY', '¥ JPY'],
            ['IDR', 'Rp IDR'],
          ]}
          onPick={setCur}
        />
      </div>
    </section>
  );

  if (!d) {
    return (
      <>
        {toolbar}
        {!valid && <p role="alert">Rentang tanggal tidak valid (maksimal 366 hari).</p>}
        {rep.loading && <Skeleton rows={4} />}
        {rep.error && <LoadError error={rep.error} onRetry={rep.reload} />}
      </>
    );
  }

  const t = d.totals;
  const maxPcsProduct = Math.max(0, ...d.byProduct.map((p) => p.pcs));
  const maxPcsLine = Math.max(0, ...d.byLine.map((p) => p.pcs));
  const maxPcsDay = Math.max(0, ...d.daily.map((p) => p.pcs));
  const maxPcsMonth = Math.max(0, ...d.monthly.map((p) => p.pcs));
  const sumUnalloc = (rows: readonly SalesGroup[]): number => rows.reduce((s, r) => s + r.unallocatedPcs, 0);
  const unpricedProducts = d.byProduct.filter((p) => p.unpricedPcs > 0);

  const lo = cur === 'JPY' ? d.unallocated.jpyMin : d.unallocated.idrMin;
  const hi = cur === 'JPY' ? d.unallocated.jpyMax : d.unallocated.idrMax;
  const rangeIncomplete = cur === 'JPY' ? d.unallocated.jpyIncomplete : d.unallocated.idrIncomplete;
  const rangeText =
    lo === null || hi === null
      ? 'Rentang nilai belum bisa dihitung (harga atau kurs belum lengkap).'
      : `Rentang nilainya ${money(lo, cur)} – ${money(hi, cur)}${rangeIncomplete ? ' (belum lengkap: ada produk tanpa harga/kurs)' : ''}.`;

  const kpiNote = (g: SalesGroup, c: Cur): ReactNode => {
    const miss = missingOf(g, c);
    if (miss > 0)
      return (
        <span className="sk-flag wa" data-tip={`Kurs belum diisi\nPcs ber-harga yang kurs ${c}-nya belum diisi tidak ikut dihitung.`}>
          {pcsFmt(miss)} pcs belum terkonversi
        </span>
      );
    if (g.pricedPcs === 0 && g.pcs > 0) return <span className="sk-flag bad">Belum ada harga terisi</span>;
    return <span>dari {pcsFmt(g.pricedPcs)} pcs ber-harga</span>;
  };

  const productCols: Col<SalesGroup>[] = [
    {
      id: 'product',
      label: 'Produk (CL No)',
      align: 'left',
      sort: (r) => r.key,
      cell: (r) => {
        const [code, name] = splitLabel(r.label);
        return (
          <span className="pcell">
            <b>{code}</b>
            {name ? <small>{name}</small> : null}
          </span>
        );
      },
      total: 'Total',
    },
    { id: 'pcs', label: 'Pcs', tip: TIP_PCS, sort: (r) => r.pcs, cell: (r) => <Bar v={r.pcs} max={maxPcsProduct} />, total: pcsFmt(t.pcs) },
    {
      id: 'price',
      label: 'Harga',
      tip: 'Status harga\nHarga per pcs diisi di tab Harga & Kurs.',
      sort: (r) => (r.pcs > 0 ? r.unpricedPcs / r.pcs : 0),
      cell: (r) =>
        r.unpricedPcs === 0 ? (
          <Chp t="Terisi" tone="ok" />
        ) : r.pricedPcs > 0 ? (
          <span data-tip={`Sebagian belum ber-harga\n${pcsFmt(r.unpricedPcs)} pcs tanpa harga pada tanggal produksi.`}>
            <Chp t={`Sebagian (${pcsFmt(r.unpricedPcs)})`} tone="wa" />
          </span>
        ) : (
          <Chp t="Belum diisi" tone="bad" />
        ),
    },
    {
      id: 'sales',
      label: `Sales (${cur})`,
      tip: tipSales(cur),
      sort: (r) => (countedOf(r, cur) > 0 ? valueOf(r, cur) : -1),
      cell: (r) => salesCell(r, cur),
      total: salesCell(t, cur),
    },
  ];

  const lineCols: Col<SalesGroup>[] = [
    { id: 'line', label: 'Line', align: 'left', sort: (r) => r.label, cell: (r) => <b>{r.label}</b>, total: 'Total' },
    {
      id: 'pcs',
      label: 'Pcs (pasti)',
      tip: TIP_PCS,
      sort: (r) => r.pcs,
      cell: (r) => <Bar v={r.pcs} max={maxPcsLine} />,
      total: pcsFmt(t.pcs),
    },
    {
      id: 'sales',
      label: `Sales (${cur})`,
      tip: tipSales(cur),
      sort: (r) => (countedOf(r, cur) > 0 ? valueOf(r, cur) : -1),
      cell: (r) => salesCell(r, cur),
      total: salesCell(t, cur),
    },
    {
      id: 'un',
      label: 'Belum teralokasi',
      tip: TIP_UNALLOC,
      sort: (r) => r.unallocatedPcs,
      cell: (r) => numCell(r.unallocatedPcs),
      total: numCell(sumUnalloc(d.byLine)),
    },
    {
      id: 'np',
      label: 'Harga belum diisi',
      tip: TIP_UNPRICED,
      sort: (r) => r.unpricedPcs,
      cell: (r) => numCell(r.unpricedPcs),
      total: numCell(t.unpricedPcs),
    },
  ];

  const periodCols = (maxPcs: number, name: string, text: (r: SalesGroup) => string): Col<SalesGroup>[] => [
    { id: 'k', label: name, align: 'left', sort: (r) => r.key, cell: (r) => <b>{text(r)}</b>, total: 'Total' },
    {
      id: 'pcs',
      label: 'Pcs (pasti)',
      tip: TIP_PCS,
      sort: (r) => r.pcs,
      cell: (r) => <Bar v={r.pcs} max={maxPcs} />,
      total: pcsFmt(t.pcs),
    },
    {
      id: 'pp',
      label: 'Pcs ber-harga',
      tip: TIP_PRICED,
      sort: (r) => r.pricedPcs,
      cell: (r) => numCell(r.pricedPcs),
      total: numCell(t.pricedPcs),
    },
    {
      id: 'sales',
      label: `Sales (${cur})`,
      tip: tipSales(cur),
      sort: (r) => (countedOf(r, cur) > 0 ? valueOf(r, cur) : -1),
      cell: (r) => salesCell(r, cur),
      total: salesCell(t, cur),
    },
    {
      id: 'un',
      label: 'Belum teralokasi',
      tip: TIP_UNALLOC,
      sort: (r) => r.unallocatedPcs,
      cell: (r) => numCell(r.unallocatedPcs),
      total: numCell(t.unallocatedPcs),
    },
  ];
  const dayCols = periodCols(maxPcsDay, 'Tanggal', (r) => fd(r.key));
  const monthCols = periodCols(maxPcsMonth, 'Bulan', (r) => monthLabel(r.key));

  const views: readonly (readonly [Breakdown, string])[] = [
    ['product', 'Produk'],
    ['line', 'Line'],
    ['day', 'Hari'],
    ['month', 'Bulan'],
  ];
  const sub: Record<Breakdown, string> = {
    product: 'Hanya report satu produk. Produk tanpa harga ditandai, tidak dihitung 0.',
    line: 'Output pasti dan sisa yang belum teralokasi per line.',
    day: 'Per tanggal produksi.',
    month: 'Setiap bulan memakai kurs bulannya sendiri.',
  };

  return (
    <>
      {toolbar}
      {!valid && <p role="alert">Rentang tanggal tidak valid (maksimal 366 hari).</p>}

      <div className="sales-kpis">
        <Kpi
          primary
          icon="trend"
          label={`Sales (${cur})`}
          value={countedOf(t, cur) > 0 ? money(valueOf(t, cur), cur) : '—'}
          note={kpiNote(t, cur)}
        />
        <Kpi
          icon="layers"
          label={`Sales (${other})`}
          value={countedOf(t, other) > 0 ? money(valueOf(t, other), other) : '—'}
          note={kpiNote(t, other)}
        />
        <Kpi
          icon="box"
          label="Output (pcs)"
          value={pcsFmt(t.pcsAll)}
          {...(t.unallocatedPcs
            ? {
                note: (
                  <span className="sk-flag wa" data-tip={TIP_UNALLOC}>
                    {pcsFmt(t.unallocatedPcs)} belum teralokasi
                  </span>
                ),
              }
            : { note: <span>{pcsFmt(t.reportCount)} report</span> })}
        />
        <Kpi
          icon="target"
          label="Output ber-harga"
          value={pct(t.pricedPct)}
          meter={t.pricedPct}
          {...(t.unpricedPcs
            ? {
                tone: 'wa' as const,
                note: (
                  <span className="sk-flag wa" data-tip={TIP_UNPRICED}>
                    {pcsFmt(t.unpricedPcs)} pcs harga belum diisi
                  </span>
                ),
              }
            : { tone: 'ok' as const, note: <span>Semua produk sudah ber-harga</span> })}
        />
      </div>

      {(t.unpricedPcs > 0 || d.fxMissing.length > 0 || t.mixedReportCount > 0) && (
        <section className="sales-notes" aria-label="Catatan kelengkapan data">
          {t.mixedReportCount > 0 && (
            <article className="sales-note wa">
              <div className="sn-main">
                <Chp t="Belum teralokasi" tone="wa" />
                <p>
                  <b>{pcsFmt(d.unallocated.pcs)} pcs</b> dari {pcsFmt(t.mixedReportCount)} report berisi lebih dari satu produk (change
                  model) dan output per CL-nya belum terisi di ConMas (biasanya report lama), jadi nilainya tidak ditebak dan tidak masuk
                  total. {rangeText}
                </p>
              </div>
            </article>
          )}
          {t.unpricedPcs > 0 && (
            <article className="sales-note bad">
              <div className="sn-main">
                <Chp t="Harga belum diisi" tone="bad" />
                <p>
                  <b>{pcsFmt(t.unpricedPcs)} pcs</b> dari {pcsFmt(unpricedProducts.length)} produk belum dihitung sebagai Sales (bukan
                  dianggap 0).
                </p>
                {canEdit && (
                  <button className="btn sn-act" type="button" onClick={onOpenMaster}>
                    Isi harga
                  </button>
                )}
              </div>
              <details className="sales-more">
                <summary>Lihat {pcsFmt(unpricedProducts.length)} produk</summary>
                <ul className="sales-chips">
                  {unpricedProducts.map((p) => {
                    const [code, name] = splitLabel(p.label);
                    return (
                      <li key={p.key} tabIndex={0} data-tip={`${name || code}\n${pcsFmt(p.unpricedPcs)} pcs belum ber-harga`}>
                        {code}
                        <small>{pcsFmt(p.unpricedPcs)}</small>
                      </li>
                    );
                  })}
                </ul>
              </details>
            </article>
          )}
          {d.fxMissing.length > 0 && (
            <article className="sales-note bad">
              <div className="sn-main">
                <Chp t="Kurs belum diisi" tone="bad" />
                <p>
                  {d.fxMissing.map((f) => `${f.currency} ${monthLabel(f.month)}`).join(', ')}. Nilai yang butuh kurs itu tidak dihitung
                  sampai kurs diisi.
                </p>
                {canEdit && (
                  <button className="btn sn-act" type="button" onClick={onOpenMaster}>
                    Isi kurs
                  </button>
                )}
              </div>
            </article>
          )}
        </section>
      )}

      {d.daily.length === 0 ? (
        <EmptyState title="Belum ada output di rentang ini" description="Ubah rentang tanggal." />
      ) : (
        <>
          <section className="card sales-chart">
            <header className="sales-head">
              <div>
                <h2>Tren harian</h2>
                <p className="sb">
                  {metric === 'sales'
                    ? `Sales (${cur}) per tanggal produksi, hanya output yang pasti ke produk.`
                    : 'Output pasti (pcs) per tanggal produksi.'}
                </p>
              </div>
              <Seg
                label="Metrik grafik"
                value={metric}
                items={[
                  ['sales', `Sales ${cur}`],
                  ['pcs', 'Output pcs'],
                ]}
                onPick={setMetricPick}
              />
            </header>
            <TrendChart
              points={points}
              label={`Grafik ${metric === 'sales' ? `Sales harian (${cur})` : 'output harian (pcs)'}`}
              formatTick={(v) => (metric === 'sales' ? (cur === 'JPY' ? '¥' : 'Rp') : '') + compactNumber(v)}
              emptyHint={
                metric === 'sales' ? 'Belum ada nilai Sales: harga belum diisi. Pilih "Output pcs" untuk melihat output.' : undefined
              }
              describe={(i) => {
                const day = days[i];
                if (!day) return '';
                const r = day.row;
                if (!r) return `${fd(day.key)}: tidak ada output`;
                return `${fd(day.key)}: ${metric === 'sales' ? money(valueOf(r, cur), cur) : `${pcsFmt(r.pcs)} pcs`}`;
              }}
              renderTip={(i) => {
                const day = days[i];
                if (!day) return null;
                const r = day.row;
                if (!r)
                  return (
                    <>
                      <div className="tt-title">{fd(day.key)}</div>
                      <div className="tt-note">Tidak ada output tercatat</div>
                    </>
                  );
                return (
                  <>
                    <div className="tt-title">{fd(r.key)}</div>
                    <div className="tt-row" style={{ '--tt-dot': 'var(--sales-acc)' } as CSSProperties}>
                      <span>
                        <i />
                        Sales ({cur})
                      </span>
                      <b>{countedOf(r, cur) > 0 ? money(valueOf(r, cur), cur) : '—'}</b>
                    </div>
                    <div className="tt-row">
                      <span>Output pasti</span>
                      <b>{pcsFmt(r.pcs)} pcs</b>
                    </div>
                    <div className="tt-row">
                      <span>Ber-harga</span>
                      <b>{pcsFmt(r.pricedPcs)} pcs</b>
                    </div>
                    {r.unallocatedPcs > 0 && (
                      <div className="tt-row is-warn">
                        <span>Belum teralokasi</span>
                        <b>{pcsFmt(r.unallocatedPcs)} pcs</b>
                      </div>
                    )}
                    {r.unpricedPcs > 0 && <div className="tt-note">{pcsFmt(r.unpricedPcs)} pcs belum punya harga</div>}
                  </>
                );
              }}
            />
          </section>

          <section className="card np sales-break">
            <header className="sales-head pad">
              <div>
                <h2>Rincian</h2>
                <p className="sb">{sub[view]}</p>
              </div>
              <div className="hub-tabs sales-seg" role="tablist" aria-label="Rincian per">
                {views.map(([k, text]) => (
                  <button
                    key={k}
                    className="hub-tab"
                    type="button"
                    role="tab"
                    id={`sales-tab-${k}`}
                    aria-selected={view === k}
                    aria-controls="sales-panel"
                    onClick={() => setView(k)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </header>
            <div id="sales-panel" role="tabpanel" aria-labelledby={`sales-tab-${view}`}>
              {view === 'product' && (
                <DataTable
                  key="product"
                  rows={d.byProduct}
                  cols={productCols}
                  rowKey={(r) => r.key}
                  initialSort={{ id: 'pcs', dir: 'desc' }}
                  searchText={(r) => r.label}
                  searchLabel="Cari produk atau CL No"
                  unit="produk"
                  emptyText="Tidak ada produk yang cocok."
                />
              )}
              {view === 'line' && (
                <DataTable
                  key="line"
                  rows={d.byLine}
                  cols={lineCols}
                  rowKey={(r) => r.key}
                  initialSort={{ id: 'pcs', dir: 'desc' }}
                  searchText={(r) => r.label}
                  searchLabel="Cari line"
                  unit="line"
                  emptyText="Tidak ada line yang cocok."
                />
              )}
              {view === 'day' && (
                <DataTable
                  key="day"
                  rows={d.daily}
                  cols={dayCols}
                  rowKey={(r) => r.key}
                  initialSort={{ id: 'k', dir: 'asc' }}
                  unit="hari"
                />
              )}
              {view === 'month' && (
                <DataTable
                  key="month"
                  rows={d.monthly}
                  cols={monthCols}
                  rowKey={(r) => r.key}
                  initialSort={{ id: 'k', dir: 'asc' }}
                  unit="bulan"
                />
              )}
            </div>
          </section>
        </>
      )}
      <p className="sb">
        {siteName(location)} · Sales = output_actual (net) × harga per pcs pada tanggal produksi. Nilai {siteName(location)} adalah
        pendapatan; tidak dijumlahkan dengan lokasi lain.
      </p>
    </>
  );
}

function MasterView({ canEdit, location, today }: { readonly canEdit: boolean; readonly location: string; readonly today: string }) {
  const prices = useApi<PriceRow[]>(`/api/v3/sales/prices?location=${location}`);
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const fx = useApi<FxRow[]>(`/api/v3/sales/fx?year=${year}`);
  const missingReport = useApi<SalesReportData>(`/api/v3/sales/report?start=${addD(today, -89)}&end=${today}&location=${location}`);
  const [msg, setMsg] = useState<[string, boolean]>(['', false]);
  const [clNo, setClNo] = useState('');

  const unpriced = (missingReport.data?.byProduct ?? []).filter((p) => p.unpricedPcs > 0 && p.key !== '(tanpa produk)');
  const currencies = useMemo(
    () => ['IDR', ...new Set((prices.data ?? []).map((p) => p.currency).filter((c) => c !== 'JPY' && c !== 'IDR'))],
    [prices.data],
  );

  const addPrice = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    api
      .post('/api/v3/sales/prices', {
        location,
        clNo: String(f.get('clNo') ?? '').trim(),
        currency: String(f.get('currency') ?? '')
          .trim()
          .toUpperCase(),
        price: Number(String(f.get('price') ?? '').replace(',', '.')),
        effectiveFrom: String(f.get('effectiveFrom') ?? ''),
      })
      .then(() => {
        setMsg(['Harga disimpan sebagai baris baru.', false]);
        setClNo('');
        form.reset();
        prices.reload();
        missingReport.reload();
      })
      .catch((err: unknown) => setMsg([errText(err), true]));
  };

  const saveFx = (e: FormEvent<HTMLFormElement>, currency: string, month: number, version: number | undefined): void => {
    e.preventDefault();
    const rate = Number(String(new FormData(e.currentTarget).get('rate') ?? '').replace(',', '.'));
    api
      .put('/api/v3/sales/fx', { currency, year, month, rateToJpy: rate, ...(version ? { version } : {}) })
      .then(() => {
        setMsg([`Kurs ${currency} ${MON[month - 1] ?? ''} ${year} disimpan.`, false]);
        fx.reload();
        missingReport.reload();
      })
      .catch((err: unknown) => setMsg([errText(err), true]));
  };

  const grouped = useMemo(() => {
    const m = new Map<string, PriceRow[]>();
    for (const p of prices.data ?? []) m.set(p.clNo, [...(m.get(p.clNo) ?? []), p]);
    return [...m.entries()];
  }, [prices.data]);

  return (
    <>
      <Toast message={msg[0]} error={msg[1]} onClose={() => setMsg(['', false])} />
      <Sec
        t="Harga per pcs"
        s={`${siteName(location)}: harga jual ke pusat. Perubahan harga = baris baru (berlaku mulai tanggalnya); riwayat tidak pernah ditimpa.`}
      />
      {canEdit && (
        <section className="card">
          <form
            onSubmit={addPrice}
            style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', alignItems: 'end' }}
          >
            <label className="fld">
              CL No produk
              <input name="clNo" required maxLength={60} list="sales-unpriced" value={clNo} onChange={(e) => setClNo(e.target.value)} />
              <datalist id="sales-unpriced">
                {unpriced.map((p) => (
                  <option key={p.key} value={p.key} label={p.label} />
                ))}
              </datalist>
            </label>
            <label className="fld">
              Mata uang
              <select name="currency" defaultValue="JPY">
                <option value="JPY">JPY</option>
                <option value="IDR">IDR</option>
              </select>
            </label>
            <label className="fld">
              Harga per pcs
              <input name="price" required inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" />
            </label>
            <label className="fld">
              Berlaku mulai
              <input name="effectiveFrom" type="date" required defaultValue={today} />
            </label>
            <button className="btn" type="submit">
              Tambah harga
            </button>
          </form>
          {unpriced.length > 0 && (
            <p className="sb">
              Produk 90 hari terakhir yang belum ber-harga:{' '}
              {unpriced.map((p) => (
                <button key={p.key} className="btn" type="button" onClick={() => setClNo(p.key)}>
                  {p.key}
                </button>
              ))}
            </p>
          )}
          <p className="sb">
            Harga dengan tanggal berlaku di masa lalu ikut mengubah angka Sales periode itu. Setiap penambahan tercatat di audit log.
          </p>
          <SalesImport
            kind="price"
            location={location}
            today={today}
            products={unpriced.map((p) => ({
              clNo: p.key,
              name: p.label.includes(' · ') ? p.label.split(' · ').slice(1).join(' · ') : undefined,
            }))}
            onApplied={() => {
              prices.reload();
              missingReport.reload();
            }}
          />
        </section>
      )}
      {prices.loading && !prices.data && <Skeleton rows={3} />}
      {prices.error && <LoadError error={prices.error} onRetry={prices.reload} />}
      {prices.data && grouped.length === 0 && (
        <EmptyState title="Belum ada harga" description={canEdit ? 'Tambahkan harga pertama di atas.' : 'Harga diisi oleh admin pusat.'} />
      )}
      {grouped.length > 0 && (
        <Tcard
          title="Riwayat harga"
          head={['CL No', 'Harga berlaku sekarang', 'Berlaku mulai', 'Riwayat sebelumnya']}
          rows={grouped.map(([cl, rows]) => {
            const now = rows.find((r) => r.effectiveFrom <= today) ?? rows[rows.length - 1];
            const rest = rows.filter((r) => r !== now);
            return [
              cl,
              now ? unitPrice(now.price, now.currency) : '—',
              now ? fd(now.effectiveFrom) : '—',
              rest.length ? rest.map((r) => `${unitPrice(r.price, r.currency)} (${r.effectiveFrom})`).join(' · ') : '—',
            ];
          })}
        />
      )}

      <Sec t="Kurs ke Yen" s="Kurs tetap per bulan (berapa Yen untuk 1 satuan mata uang). Laporan bulan lalu memakai kurs bulan itu." />
      <section className="card">
        <label className="fld" style={{ maxWidth: 160 }}>
          Tahun
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[0, 1, 2]
              .map((i) => Number(today.slice(0, 4)) - i)
              .map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
          </select>
        </label>
        {fx.error && <LoadError error={fx.error} onRetry={fx.reload} />}
        {canEdit && (
          <SalesImport
            kind="fx"
            year={year}
            existing={new Map((fx.data ?? []).filter((r) => r.currency === 'IDR').map((r) => [r.month, r.rateToJpy]))}
            onApplied={() => {
              fx.reload();
              missingReport.reload();
            }}
          />
        )}
        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>Bulan</th>
                {currencies.map((c) => (
                  <th key={c}>1 {c} = ¥</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <tr key={m}>
                  <td>{MON[m - 1]}</td>
                  {currencies.map((c) => {
                    const row = (fx.data ?? []).find((r) => r.currency === c && r.month === m);
                    return (
                      <td key={c}>
                        {canEdit ? (
                          <form
                            onSubmit={(e) => saveFx(e, c, m, row?.version)}
                            style={{ display: 'flex', gap: 6 }}
                            key={`${c}-${m}-${row?.version ?? 0}`}
                          >
                            <input
                              name="rate"
                              aria-label={`Kurs ${c} ${MON[m - 1]} ${year}`}
                              inputMode="decimal"
                              defaultValue={row ? String(row.rateToJpy) : ''}
                              placeholder="belum diisi"
                              style={{ width: 110 }}
                            />
                            <button className="btn" type="submit">
                              Simpan
                            </button>
                          </form>
                        ) : row ? (
                          String(row.rateToJpy)
                        ) : (
                          <Chp t="Belum diisi" tone="bad" />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

export function Sales() {
  const { me } = useAuth();
  const access = useSalesAccess();
  const [tab, setTab] = useState<'report' | 'master'>('report');
  const today = me?.today ?? new Date().toISOString().slice(0, 10);

  if (access.state === 'loading' || access.state === 'idle')
    return (
      <div className="page">
        <Skeleton rows={4} />
      </div>
    );
  if (access.state === 'none' || !access.config)
    return (
      <div className="page">
        <EmptyState title="Sales tidak tersedia" description="Akun ini tidak punya akses Sales untuk lokasi yang aktif." />
      </div>
    );
  const location = access.config.locations[0] ?? 'internal';
  return (
    <div className="page">
      <PageLead
        note={`Sales ${siteName(location)}: output × harga per pcs, dikonversi ke Yen pusat. Angka tidak ditebak: change model tanpa output per CL dan produk tanpa harga ditampilkan terpisah.`}
      >
        <Tabs tab={tab} onTab={setTab} />
      </PageLead>
      {tab === 'report' ? (
        <ReportView location={location} canEdit={access.config.canEdit} onOpenMaster={() => setTab('master')} />
      ) : (
        <MasterView canEdit={access.config.canEdit} location={location} today={today} />
      )}
    </div>
  );
}

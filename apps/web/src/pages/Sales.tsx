import { useMemo, useState, type FormEvent } from 'react';
import type { SalesGroup } from '@v3/shared';
import { Kp2, PageLead, Sec, Tcard, Chp } from '../components/common';
import { EmptyState, Skeleton, Toast } from '../components/DashboardUI';
import { LoadError } from '../components/common';
import { LineChart } from '../components/LineChart';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { addD, addM, lastOfMonth } from '../lib/dates';
import { MON, fd, pct } from '../lib/format';
import { money, pcsFmt, unitPrice, useSalesAccess, type Cur, type FxRow, type PriceRow, type SalesReportData } from '../lib/sales';
import { SalesImport } from './SalesImport';
import { siteName } from '../lib/sites';
import { useApi } from '../lib/useApi';

const errText = (e: unknown): string => (e instanceof ApiError ? e.message : 'Terjadi kesalahan. Coba lagi.');
const monthLabel = (ym: string): string => `${MON[Number(ym.slice(5, 7)) - 1] ?? ''} ${ym.slice(0, 4)}`;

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

function CurrencyToggle({ cur, onCur }: { readonly cur: Cur; readonly onCur: (c: Cur) => void }) {
  return (
    <div className="hub-tabs" role="group" aria-label="Mata uang tampilan">
      {(['JPY', 'IDR'] as const).map((c) => (
        <button key={c} className="hub-tab" type="button" aria-pressed={cur === c} aria-selected={cur === c} onClick={() => onCur(c)}>
          {c === 'JPY' ? '¥ JPY' : 'Rp IDR'}
        </button>
      ))}
    </div>
  );
}

const valueOf = (g: SalesGroup, cur: Cur): number => (cur === 'JPY' ? g.jpy : g.idr);
const missingOf = (g: SalesGroup, cur: Cur): number => (cur === 'JPY' ? g.jpyMissingPcs : g.idrMissingPcs);

function ReportView({ location }: { readonly location: string }) {
  const { me } = useAuth();
  const today = me?.today ?? new Date().toISOString().slice(0, 10);
  const [start, setStart] = useState(`${today.slice(0, 7)}-01`);
  const [end, setEnd] = useState(today);
  const [cur, setCur] = useState<Cur>('JPY');
  const valid = start <= end && end <= addD(start, 365);
  const url = valid ? `/api/v3/sales/report?start=${start}&end=${end}&location=${location}` : null;
  const rep = useApi<SalesReportData>(url);
  const d = rep.data;

  const preset = (k: 'mtd' | 'lm' | '30d'): void => {
    if (k === 'mtd') {
      setStart(`${today.slice(0, 7)}-01`);
      setEnd(today);
    } else if (k === 'lm') {
      const lm = addM(today.slice(0, 7), -1);
      setStart(`${lm}-01`);
      setEnd(lastOfMonth(lm));
    } else {
      setStart(addD(today, -29));
      setEnd(today);
    }
  };

  const other: Cur = cur === 'JPY' ? 'IDR' : 'JPY';
  const dailyLabels = useMemo(() => (d?.daily ?? []).map((x) => x.key.slice(8) + '/' + x.key.slice(5, 7)), [d]);

  return (
    <>
      <div className="page-lead">
        <div className="act" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="fld">
            Dari
            <input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="fld">
            Sampai
            <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <button className="btn" type="button" onClick={() => preset('mtd')}>
            Bulan ini
          </button>
          <button className="btn" type="button" onClick={() => preset('lm')}>
            Bulan lalu
          </button>
          <button className="btn" type="button" onClick={() => preset('30d')}>
            30 hari
          </button>
          <CurrencyToggle cur={cur} onCur={setCur} />
        </div>
      </div>
      {!valid && <p role="alert">Rentang tanggal tidak valid (maksimal 366 hari).</p>}
      {rep.loading && !d && <Skeleton rows={4} />}
      {rep.error && <LoadError error={rep.error} onRetry={rep.reload} />}
      {d && (
        <>
          <div className="master-kpis" style={{ marginTop: 12 }}>
            <Kp2
              l={`Sales (${cur})`}
              v={money(valueOf(d.totals, cur), cur)}
              d={missingOf(d.totals, cur) ? `${pcsFmt(missingOf(d.totals, cur))} pcs belum terkonversi` : undefined}
            />
            <Kp2
              l={`Sales (${other})`}
              v={money(valueOf(d.totals, other), other)}
              d={missingOf(d.totals, other) ? `${pcsFmt(missingOf(d.totals, other))} pcs belum terkonversi` : undefined}
            />
            <Kp2
              l="Output (pcs)"
              v={pcsFmt(d.totals.pcsAll)}
              d={d.totals.unallocatedPcs ? `${pcsFmt(d.totals.unallocatedPcs)} belum teralokasi` : undefined}
            />
            <Kp2
              l="Output ber-harga"
              v={pct(d.totals.pricedPct)}
              d={d.totals.unpricedPcs ? `${pcsFmt(d.totals.unpricedPcs)} pcs harga belum diisi` : undefined}
              tone={d.totals.unpricedPcs ? 'wa' : ''}
            />
          </div>

          {(d.totals.unpricedPcs > 0 || d.fxMissing.length > 0 || d.totals.mixedReportCount > 0) && (
            <section className="card" aria-label="Catatan kelengkapan data" style={{ marginTop: 12 }}>
              {d.totals.mixedReportCount > 0 && (
                <p>
                  <Chp t="Belum teralokasi" tone="wa" /> {pcsFmt(d.unallocated.pcs)} pcs dari {pcsFmt(d.totals.mixedReportCount)} report
                  dengan lebih dari satu produk (change model). Data ConMas hanya punya satu angka output per report, jadi nilainya tidak
                  ditebak dan tidak masuk total di atas.{' '}
                  {(() => {
                    const lo = cur === 'JPY' ? d.unallocated.jpyMin : d.unallocated.idrMin;
                    const hi = cur === 'JPY' ? d.unallocated.jpyMax : d.unallocated.idrMax;
                    const incomplete = cur === 'JPY' ? d.unallocated.jpyIncomplete : d.unallocated.idrIncomplete;
                    if (lo === null || hi === null) return 'Rentang nilai belum bisa dihitung (harga atau kurs belum lengkap).';
                    return `Rentang nilainya ${money(lo, cur)} – ${money(hi, cur)}${incomplete ? ' (belum lengkap: ada produk tanpa harga/kurs)' : ''}.`;
                  })()}
                </p>
              )}
              {d.totals.unpricedPcs > 0 && (
                <p>
                  <Chp t="Harga belum diisi" tone="bad" /> {pcsFmt(d.totals.unpricedPcs)} pcs belum dihitung sebagai Sales (bukan dianggap
                  0):{' '}
                  {d.byProduct
                    .filter((p) => p.unpricedPcs > 0)
                    .map((p) => p.label)
                    .join(', ')}
                  .
                </p>
              )}
              {d.fxMissing.length > 0 && (
                <p>
                  <Chp t="Kurs belum diisi" tone="bad" /> {d.fxMissing.map((f) => `${f.currency} ${monthLabel(f.month)}`).join(', ')}. Nilai
                  yang butuh kurs itu tidak dihitung sampai kurs diisi.
                </p>
              )}
            </section>
          )}

          {d.daily.length === 0 ? (
            <EmptyState title="Belum ada output di rentang ini" description="Ubah rentang tanggal." />
          ) : (
            <>
              <Sec t="Tren harian" s={`Sales (${cur}) per tanggal produksi — hanya output yang bisa diatribusikan pasti ke produk`} />
              <section className="card">
                <LineChart
                  series={[{ d: d.daily.map((x) => valueOf(x, cur)), c: 'var(--acc)', w: 2 }]}
                  labels={dailyLabels}
                  al={`Sales harian (${cur})`}
                />
              </section>
              <Tcard
                title="Per bulan"
                sub="Setiap bulan memakai kurs bulannya sendiri"
                head={['Bulan', 'Pcs (pasti)', 'Pcs ber-harga', `Sales (${cur})`, 'Belum teralokasi (pcs)']}
                rows={d.monthly.map((m) => [
                  monthLabel(m.key),
                  pcsFmt(m.pcs),
                  pcsFmt(m.pricedPcs),
                  money(valueOf(m, cur), cur),
                  pcsFmt(m.unallocatedPcs),
                ])}
              />
              <Tcard
                title="Per hari"
                head={['Tanggal', 'Pcs (pasti)', 'Pcs ber-harga', `Sales (${cur})`, 'Belum teralokasi (pcs)']}
                rows={d.daily.map((m) => [
                  fd(m.key),
                  pcsFmt(m.pcs),
                  pcsFmt(m.pricedPcs),
                  money(valueOf(m, cur), cur),
                  pcsFmt(m.unallocatedPcs),
                ])}
              />
              <Tcard
                title="Per produk"
                sub="Hanya report satu produk. Produk tanpa harga ditandai, tidak dihitung 0."
                head={['Produk (CL No)', 'Pcs', 'Harga', `Sales (${cur})`]}
                rows={d.byProduct.map((p) => [
                  p.label,
                  pcsFmt(p.pcs),
                  p.unpricedPcs > 0 ? (
                    <Chp
                      key="x"
                      t={p.pricedPcs > 0 ? `Sebagian belum diisi (${pcsFmt(p.unpricedPcs)} pcs)` : 'Harga belum diisi'}
                      tone="bad"
                    />
                  ) : (
                    'Terisi'
                  ),
                  p.pricedPcs > 0 ? money(valueOf(p, cur), cur) : '—',
                ])}
              />
              <Tcard
                title="Per line"
                head={['Line', 'Pcs (pasti)', `Sales (${cur})`, 'Belum teralokasi (pcs)', 'Harga belum diisi (pcs)']}
                rows={d.byLine.map((l) => [
                  l.label,
                  pcsFmt(l.pcs),
                  money(valueOf(l, cur), cur),
                  pcsFmt(l.unallocatedPcs),
                  pcsFmt(l.unpricedPcs),
                ])}
              />
            </>
          )}
          <p className="sb">
            {siteName(location)} · Sales = output_actual (net) × harga per pcs pada tanggal produksi. Nilai {siteName(location)} adalah
            pendapatan; tidak dijumlahkan dengan lokasi lain.
          </p>
        </>
      )}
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

  if (access.state === 'loading' || access.state === 'idle') return <Skeleton rows={4} />;
  if (access.state === 'none' || !access.config)
    return <EmptyState title="Sales tidak tersedia" description="Akun ini tidak punya akses Sales untuk lokasi yang aktif." />;
  const location = access.config.locations[0] ?? 'internal';
  return (
    <>
      <PageLead
        note={`Sales ${siteName(location)}: output × harga per pcs, dikonversi ke Yen pusat. Angka tidak ditebak: report change model dan produk tanpa harga ditampilkan terpisah.`}
      >
        <Tabs tab={tab} onTab={setTab} />
      </PageLead>
      {tab === 'report' ? (
        <ReportView location={location} />
      ) : (
        <MasterView canEdit={access.config.canEdit} location={location} today={today} />
      )}
    </>
  );
}

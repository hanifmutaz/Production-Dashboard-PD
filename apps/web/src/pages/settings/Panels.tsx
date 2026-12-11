import { ConfirmDialog, Toast } from '../../components/DashboardUI';
// Panel Settings yang memakai API asli (bukan penyimpanan settings generik).
import { carryWorkDates, formatDateRanges } from '@v3/shared';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { addM, dayList, lastOfMonth } from '../../lib/dates';
import { fmt } from '../../lib/format';
import { Icon } from '../../lib/icons';
import { useConfig } from '../../lib/kpi';
import { siteName, SITES, visibleSites } from '../../lib/sites';
import { useApi, type ApiState } from '../../lib/useApi';
import { Editor, ListTable, type Lookups } from './Fields';
import { MENU_OPTIONS, SPEC, type Field } from './spec';
import { resolveRoleAccess } from '../../lib/roleForm';
import { useSaveSetting } from './Settings';
import { TargetImport } from './TargetImport';
import { WorkDatesPicker } from './WorkDatesPicker';

/** Salinan objek tanpa satu key (pengganti `delete obj[key]` yang dilarang lint). */
function omitKey<T>(obj: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));
}

const errText = (e: unknown, fallback = 'Gagal menyimpan.'): string =>
  e instanceof ApiError ? e.message : e instanceof Error ? e.message : fallback;

function Feedback({ msg, error }: { readonly msg: string; readonly error?: boolean }) {
  return msg ? (
    <p id="settings-feedback" className="settings-feedback" role={error ? 'alert' : 'status'} {...(error ? { 'data-error': '' } : {})}>
      {msg}
    </p>
  ) : null;
}

// ---------- Line ----------
interface LineRec {
  readonly line_code: string;
  readonly description: string;
  readonly shift_scheme: number;
  readonly location: string;
  readonly active: boolean;
  readonly version: number;
  readonly product: string;
  /** Manual bila diisi, kalau kosong otomatis dari ConMas. */
  readonly series: string;
  readonly external_code: string;
  readonly cycle_time: number | null;
}

export function LinesPanel({ lookups, onChange }: { readonly lookups: Lookups; readonly onChange: () => void }) {
  const lines = useApi<LineRec[]>('/api/v3/lines/all');
  const { me, can } = useAuth();
  const visible = visibleSites(me);
  const global = visible.length > 1;
  const canEdit = can('config.edit');
  const canDiscover = canEdit && (global || (!!me?.instance && visible.includes('internal')));
  const disc = useApi<string[]>(canDiscover ? '/api/v3/lines/discover' : null);
  const eff = useApi<{ line_discovery: { shift_scheme: number; location: string } }>(global ? '/api/v3/settings/effective' : null);
  const save = useSaveSetting();
  const [editing, setEditing] = useState<string | null>(null);
  const [msg, setMsg] = useState<[string, boolean]>(['', false]);
  const rec = editing === 'new' ? null : lines.data?.find((l) => l.line_code === editing);
  const put = async (code: string, v: Record<string, unknown>, version?: number): Promise<void> => {
    await api.put(`/api/v3/lines/${encodeURIComponent(code)}`, {
      description: String(v['name'] ?? ''),
      shift_scheme: Number(v['scheme'] ?? 2),
      tempat: String(v['site'] ?? visible[0] ?? 'internal'),
      active: v['active'] !== false,
      product: String(v['product'] ?? ''),
      external_code: String(v['external'] ?? ''),
      cycle_time: v['cycle'] === '' || v['cycle'] === undefined ? null : Number(v['cycle']),
      ...(version ? { version } : {}),
    });
  };
  const reload = (): void => {
    lines.reload();
    disc.reload();
    onChange();
  };
  const fields = (SPEC['lines'] ?? []).map((f) =>
    f[0] === 'code' && editing !== 'new' ? ([f[0], `${f[1]} (tidak bisa diubah)`, 'text', true] as Field) : f,
  );
  return (
    <>
      <Toast message={msg[0]} error={msg[1]} onClose={() => setMsg(['', false])} />
      {editing ? (
        <Editor
          section="lines"
          label="Line"
          isList
          fields={fields}
          lookups={lookups}
          record={
            rec
              ? {
                  id: rec.line_code,
                  site: rec.location,
                  code: rec.line_code,
                  name: rec.description,
                  product: rec.product,
                  external: rec.external_code,
                  cycle: rec.cycle_time ?? '',
                  scheme: String(rec.shift_scheme),
                }
              : { site: visible[0] ?? 'internal', scheme: '2' }
          }
          onCancel={() => setEditing(null)}
          onSave={async (v) => {
            const code = rec ? rec.line_code : String(v['code'] ?? '').toUpperCase();
            if (!/^[A-Za-z0-9_-]{1,40}$/.test(code)) throw new Error('Kode line hanya huruf, angka, _ dan -.');
            try {
              await put(code, { ...v, active: rec ? rec.active : true }, rec?.version);
            } catch (e) {
              throw new Error(errText(e), { cause: e });
            }
            setMsg(['Line disimpan.', false]);
            setEditing(null);
            reload();
          }}
        />
      ) : null}
      <ListTable
        label="Line"
        readOnly={!canEdit}
        rows={(lines.data ?? []).map((l) => ({
          id: l.line_code,
          active: l.active,
          title: l.description && l.description !== l.line_code ? `${l.line_code} · ${l.description}` : l.line_code,
          detail: [siteName(l.location), l.series, `${l.shift_scheme} shift`, l.cycle_time ? `${l.cycle_time} s` : null],
        }))}
        onNew={() => setEditing('new')}
        onEdit={setEditing}
        onToggle={(id) => {
          const l = lines.data?.find((x) => x.line_code === id);
          if (!l) return;
          put(
            id,
            {
              name: l.description,
              scheme: l.shift_scheme,
              site: l.location,
              product: l.product,
              external: l.external_code,
              cycle: l.cycle_time ?? '',
              active: !l.active,
            },
            l.version,
          )
            .then(() => (setMsg([`Line ${id} ${l.active ? 'dinonaktifkan' : 'diaktifkan'}.`, false]), reload()))
            .catch((e: unknown) => setMsg([errText(e), true]));
        }}
      />
      {canDiscover && (
        <section className="settings-card">
          <header>
            <div>
              <h3>Line baru dari i-Reporter</h3>
              <p>{disc.loading ? 'Memeriksa…' : disc.error || `${disc.data?.length ?? 0} line ditemukan di ConMas yang belum terdaftar`}</p>
            </div>
            <button
              className="btn pri"
              type="button"
              disabled={disc.loading || !disc.data?.length}
              onClick={() =>
                api
                  .post<{ added: string[] }>('/api/v3/lines/sync')
                  .then((r) => (setMsg([`${r.data?.added.length ?? 0} line didaftarkan.`, false]), reload()))
                  .catch((e: unknown) => setMsg([errText(e), true]))
              }
            >
              Daftarkan semua
            </button>
          </header>
          {disc.data?.length ? <p className="settings-help">{disc.data.join(', ')}</p> : null}
          {disc.error ? (
            <button className="btn" type="button" onClick={disc.reload}>
              Coba lagi
            </button>
          ) : null}
          {me?.instance ? (
            <p className="settings-help">
              Line didaftarkan ke {siteName('internal')}. Setelah terdaftar, muat ulang dashboard untuk melihat data produksi.
            </p>
          ) : null}
          {eff.data && !me?.instance ? (
            <form
              className="settings-fields"
              key={JSON.stringify(eff.data.line_discovery)}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                save('line_discovery', { shift_scheme: Number(f.get('scheme')), location: String(f.get('location')) })
                  .then(() => (setMsg(['Default line baru disimpan.', false]), eff.reload()))
                  .catch((err: unknown) => setMsg([errText(err), true]));
              }}
            >
              <div className="setting-field">
                <label htmlFor="ld-scheme">Default skema shift line baru</label>
                <select id="ld-scheme" name="scheme" defaultValue={String(eff.data.line_discovery.shift_scheme)}>
                  <option value="2">2 shift</option>
                  <option value="3">3 shift</option>
                </select>
              </div>
              <div className="setting-field">
                <label htmlFor="ld-loc">Default lokasi line baru</label>
                <select id="ld-loc" name="location" defaultValue={eff.data.line_discovery.location}>
                  {SITES.map((s) => (
                    <option key={s} value={s}>
                      {siteName(s)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="settings-save">
                <button className="btn" type="submit">
                  Simpan default
                </button>
              </div>
            </form>
          ) : null}
        </section>
      )}
    </>
  );
}

// ---------- Target Produksi ----------
interface Plan {
  /** Σ target line aktif per lokasi (dihitung server dari line_targets; tidak diinput manual). */
  readonly locations: readonly { location: string; target: number }[];
  readonly lines: readonly {
    line_code: string;
    target: number;
    work_days: number;
    /** Tanggal hari kerja line bulan ini; kosong = data lama (hanya jumlah hari). */
    work_dates?: string[];
    /** Status aktif line di Master Produksi. */
    active?: boolean;
    note: string;
    version: number;
  }[];
}

type MasterLines = ApiState<Pick<LineRec, 'line_code' | 'series' | 'location' | 'active'>[]>;
/** dates = tanggal kerja line bulan ini; legacyDays = jumlah hari data lama yang belum punya tanggal. */
type TargetDraft = { qty: string; dates: string[]; legacyDays: number | null; note: string; version?: number };
const sameDates = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((d, i) => d === b[i]);
type PlanningProps = { readonly master: MasterLines };

export function PlanningPanel({ master }: PlanningProps) {
  const { me } = useAuth();
  const [period, setPeriod] = useState((me?.today ?? '').slice(0, 7));
  return <MonthTargets key={period} master={master} period={period} changePeriod={setPeriod} />;
}

function MonthTargets({
  master,
  period,
  changePeriod,
}: PlanningProps & {
  readonly period: string;
  readonly changePeriod: (month: string) => void;
}) {
  const { me, can } = useAuth();
  const canEdit = can('config.edit');
  const visible = visibleSites(me);
  const [year, month] = period.split('-').map(Number);
  const { sites } = useConfig();
  const [site, setSite] = useState<string>(visible[0] ?? 'internal');
  const query = `year=${year}&month=${month}`;
  const plan = useApi<Plan>(`/api/v3/planning?${query}`);
  const calendar = useApi<{ holidays: string[] }>(`/api/v3/executive/calendar?tempat=${site}&${query}`);
  const [drafts, setDrafts] = useState<Record<string, TargetDraft>>({});
  const [search, setSearch] = useState('');
  const [missing, setMissing] = useState(false);
  const [hideInactive, setHideInactive] = useState(false);
  const [openDates, setOpenDates] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<[string, boolean]>(['', false]);
  const holidays = new Set(calendar.data?.holidays);
  // Tanggal kerja menurut kalender lokasi: bawaan untuk line yang belum punya tanggal sendiri.
  const calendarDates = calendar.data ? dayList(`${period}-01`, lastOfMonth(period)).filter((d) => !holidays.has(d)) : [];
  const saved = new Map<string, TargetDraft>();
  for (const t of plan.data?.lines ?? []) {
    const dates = [...(t.work_dates ?? [])].sort();
    saved.set('line:' + t.line_code, {
      qty: String(t.target),
      dates,
      legacyDays: dates.length ? null : t.work_days,
      note: t.note,
      version: t.version,
    });
  }
  const locationTotal = new Map((plan.data?.locations ?? []).map((t) => [t.location, t.target]));
  // Line di lokasi terpilih. Line nonaktif di Master Produksi ikut tampil, tetapi tidak bisa diatur targetnya.
  const lines = new Map(
    (master.data ?? []).filter((l) => l.location === site).map((l) => [l.line_code, { series: l.series, active: l.active }]),
  );
  // Keep previously planned lines accessible if the master record was removed.
  const known = new Set((master.data ?? []).map((l) => l.line_code));
  for (const l of plan.data?.lines ?? []) if (!known.has(l.line_code)) lines.set(l.line_code, { series: '', active: l.active !== false });
  const inactive = new Set([...lines].filter(([, l]) => !l.active).map(([code]) => code));
  const baseline = (id: string): TargetDraft =>
    saved.get(id) ?? { qty: '', dates: id.startsWith('line:') ? calendarDates : [], legacyDays: null, note: '' };
  const value = (id: string) => drafts[id] ?? baseline(id);
  const edit = (id: string, changes: Partial<TargetDraft>) => {
    const original = baseline(id);
    const next = { ...value(id), ...changes };
    setDrafts((old) =>
      next.qty === original.qty &&
      sameDates(next.dates, original.dates) &&
      next.legacyDays === original.legacyDays &&
      next.note === original.note
        ? omitKey(old, id)
        : { ...old, [id]: next },
    );
  };
  const pending = Object.entries(drafts);
  const ready = Boolean(plan.data && master.data && calendar.data) && !plan.loading && !master.loading && !calendar.loading;
  const save = async () => {
    if (busy || !ready || !pending.length) return;
    for (const [id, d] of pending) {
      const label = id.slice(id.indexOf(':') + 1);
      if (!/^\d+$/.test(d.qty) || Number(d.qty) > 1_000_000_000) {
        setMessage([`Isi target ${label} dengan angka bulat 0–1.000.000.000 pcs.`, true]);
        return;
      }
      // Target 0 = line sengaja tanpa target bulan ini: tanggal kerja tidak wajib.
      if (Number(d.qty) > 0 && !d.dates.length && !d.legacyDays) {
        setMessage([`Pilih minimal satu tanggal kerja untuk ${label}, atau isi target 0 bila line ini tidak punya target.`, true]);
        return;
      }
      if (inactive.has(label)) {
        setMessage([`Line ${label} nonaktif. Aktifkan dulu di Master Produksi.`, true]);
        return;
      }
      if (d.version !== saved.get(id)?.version) {
        setMessage([`Target ${label} berubah. Batalkan isian baris itu untuk melihat nilai terbaru sebelum mengedit lagi.`, true]);
        return;
      }
    }
    setBusy(true);
    let completed = 0;
    let current = '';
    try {
      for (const [id, d] of pending) {
        current = id.slice(id.indexOf(':') + 1);
        const body = { year, month, target: Number(d.qty), version: d.version };
        const days = d.dates.length ? { work_dates: d.dates } : d.legacyDays ? { work_days: d.legacyDays } : { work_dates: [] };
        await api.put('/api/v3/planning/line', { ...body, line_code: current, ...days, note: d.note });
        completed += 1;
        setDrafts((old) => omitKey(old, id));
      }
      setMessage([`${completed} target disimpan.`, false]);
    } catch (e) {
      setMessage([`${completed} target disimpan. ${current}: ${errText(e)}`, true]);
    } finally {
      plan.reload();
      setBusy(false);
    }
  };
  const undo = (id: string) =>
    drafts[id] ? (
      <button
        className="btn"
        type="button"
        disabled={busy}
        aria-label={`Batalkan isian ${id.slice(id.indexOf(':') + 1)}`}
        onClick={() => setDrafts((old) => omitKey(old, id))}
      >
        Batal
      </button>
    ) : null;
  const input = (id: string, label: string) =>
    !canEdit ? (
      value(id).qty || '—'
    ) : (
      <input
        type="number"
        aria-label={label}
        min={0}
        max={1000000000}
        style={{ width: '10rem' }}
        placeholder="Belum ada target"
        step="1"
        disabled={!ready || busy}
        value={value(id).qty}
        onChange={(e) => edit(id, { qty: e.target.value })}
      />
    );
  const dayCount = (d: TargetDraft): number => d.dates.length || d.legacyDays || 0;
  const copyPrevious = async () => {
    if (busy || !ready) return;
    const before = addM(period, -1);
    setBusy(true);
    try {
      const res = await api.get<Plan>(`/api/v3/planning?year=${before.slice(0, 4)}&month=${Number(before.slice(5))}`);
      const copied: Record<string, TargetDraft> = {};
      for (const p of res.data?.lines ?? []) {
        const id = 'line:' + p.line_code;
        // Hanya line aktif di lokasi ini yang belum punya target bulan ini; yang sudah ada tidak ditimpa.
        if (!lines.get(p.line_code)?.active || saved.has(id) || drafts[id]) continue;
        const carried = p.work_dates?.length ? carryWorkDates(p.work_dates, year ?? 0, month ?? 0) : [];
        copied[id] = { qty: String(p.target), dates: carried.length ? carried : calendarDates, legacyDays: null, note: p.note };
      }
      const n = Object.keys(copied).length;
      if (n) setDrafts((old) => ({ ...old, ...copied }));
      setMessage([
        n
          ? `${n} line disalin dari ${before}. Periksa tanggal dan targetnya, lalu klik Simpan perubahan.`
          : `Tidak ada line yang bisa disalin dari ${before} (kosong, atau targetnya sudah ada bulan ini).`,
        !n,
      ]);
    } catch (e) {
      setMessage([errText(e, 'Gagal membaca target bulan lalu.'), true]);
    } finally {
      setBusy(false);
    }
  };
  const needle = search.trim().toLowerCase();
  const filteredLines = [...lines].filter(
    ([code, { series }]) =>
      `${code} ${series}`.toLowerCase().includes(needle) &&
      (!missing || !saved.has('line:' + code)) &&
      !(hideInactive && inactive.has(code)),
  );
  const error = master.error || plan.error || calendar.error;
  // Line aktif tanpa target tidak punya plan di Monitoring/Executive; outputnya tetap dihitung di Actual.
  // "Belum diisi" = lupa diisi; target 0 = sengaja ditandai tanpa target (dipisah supaya yang lupa terlihat).
  const noTarget = [...lines].filter(([code]) => !inactive.has(code) && !saved.has('line:' + code));
  const zeroTarget = [...lines].filter(([code]) => !inactive.has(code) && saved.get('line:' + code)?.qty === '0').length;
  const activeCount = [...lines].filter(([code]) => !inactive.has(code)).length;
  return (
    <>
      <section className="settings-card settings-list">
        <header>
          <h3>Target lokasi (total target line)</h3>
          <input
            type="month"
            aria-label="Bulan target"
            value={period}
            min="2024-01"
            max="2099-12"
            disabled={busy}
            onChange={(e) => {
              if (e.target.value && (!pending.length || window.confirm('Buang perubahan bulan ini?'))) changePeriod(e.target.value);
            }}
          />
        </header>
        <div className="settings-table">
          <table>
            <thead>
              <tr>
                <th>Lokasi</th>
                <th>Target bulanan (pcs)</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((site) => (
                <tr key={site}>
                  <th scope="row">{siteName(site)}</th>
                  <td>
                    {sites[site] === 'ok' || locationTotal.has(site)
                      ? locationTotal.has(site)
                        ? fmt(locationTotal.get(site) ?? 0)
                        : '—'
                      : 'On Hold'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="settings-card settings-list">
        <header>
          <h3>Target per line</h3>
          {visible.length > 1 && (
            <select
              aria-label="Lokasi target line"
              value={site}
              disabled={busy || pending.length > 0}
              onChange={(e) => setSite(e.target.value)}
            >
              {visible
                .filter((s) => sites[s])
                .map((s) => (
                  <option key={s} value={s}>
                    {siteName(s)}
                  </option>
                ))}
            </select>
          )}
          {canEdit && (
            <button type="button" className="btn" disabled={!ready || busy} onClick={() => void copyPrevious()}>
              Salin dari bulan lalu
            </button>
          )}
          {canEdit && (
            <button type="button" className="btn" disabled={!ready || busy || !pending.length} onClick={() => void save()}>
              {busy ? 'Menyimpan…' : `Simpan perubahan${pending.length ? ` (${pending.length})` : ''}`}
            </button>
          )}
        </header>
        <Feedback msg={error || message[0]} error={Boolean(error) || message[1]} />
        {ready && (noTarget.length > 0 || zeroTarget > 0) && (
          <p className="settings-help" role="note">
            {noTarget.length > 0 ? `${noTarget.length} dari ${activeCount} line aktif belum diisi targetnya bulan ini. ` : ''}
            {zeroTarget > 0 ? `${zeroTarget} line ditandai tanpa target (0). ` : ''}
            Isi <strong>0</strong> untuk line yang memang tidak punya target (tanggal kerja tidak wajib). Line tanpa target tidak punya
            Target/Gap di Monitoring dan Executive, tetapi outputnya tetap dihitung di Actual.
          </p>
        )}
        {canEdit && (
          <TargetImport
            year={year ?? 0}
            month={month ?? 0}
            site={site}
            templateLines={[...lines]
              .filter(([code]) => !inactive.has(code))
              .map(([code, { series }]) => {
                const t = saved.get('line:' + code);
                return {
                  line_code: code,
                  series,
                  target: t ? Number(t.qty) : undefined,
                  // Line baru diisi tanggal kalender lokasi; data lama tanpa tanggal tetap memakai jumlah hari.
                  work_dates: t ? t.dates : calendarDates,
                  work_days: t && !t.dates.length ? (t.legacyDays ?? undefined) : undefined,
                  note: t?.note || undefined,
                };
              })}
            blocked={
              !ready || busy
                ? 'Data belum siap dimuat.'
                : pending.length
                  ? 'Simpan atau batalkan perubahan di tabel dulu sebelum impor.'
                  : ''
            }
            onApplied={plan.reload}
          />
        )}
        <div className="settings-tabs">
          <input
            type="search"
            aria-label="Cari line atau series"
            placeholder="Cari line atau series"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <label>
            <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} /> Belum ada target
          </label>
          {inactive.size > 0 && (
            <label>
              <input type="checkbox" checked={hideInactive} onChange={(e) => setHideInactive(e.target.checked)} /> Sembunyikan line nonaktif
            </label>
          )}
        </div>
        <div className="settings-table target-line-scroll" style={{ overflow: 'auto', maxHeight: '60vh' }}>
          <table>
            <thead>
              <tr>
                <th>Line</th>
                <th>Series</th>
                <th>Target bulanan (pcs)</th>
                <th>Tanggal kerja</th>
                <th>Target/hari (pcs)</th>
                <th>Catatan</th>
                {canEdit && <th>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {filteredLines.flatMap(([code, { series: product }]) => {
                const id = 'line:' + code;
                const d = value(id);
                const off = inactive.has(code);
                const days = dayCount(d);
                const zero = d.qty === '0';
                const rows = [
                  <tr key={code} className={off ? 'line-inactive' : undefined} {...(off ? { 'aria-disabled': true } : {})}>
                    <th scope="row">
                      {code}
                      {off && (
                        <span className="badge" title="Line dinonaktifkan di Master Produksi. Aktifkan dulu untuk mengatur target.">
                          Nonaktif
                        </span>
                      )}
                    </th>
                    <td>{product || '—'}</td>
                    <td>{off ? '—' : input(id, `Target bulanan ${code}`)}</td>
                    <td>
                      {off ? (
                        '—'
                      ) : (
                        <div className="target-dates-cell">
                          <span
                            data-tip={
                              d.dates.length
                                ? `Tgl ${formatDateRanges(d.dates)}`
                                : d.legacyDays
                                  ? 'Tanggal belum dipilih (ikut kalender kerja)'
                                  : undefined
                            }
                            tabIndex={d.dates.length || d.legacyDays ? 0 : undefined}
                          >
                            {zero && !d.dates.length ? (
                              <span className="badge" data-tip="Target 0: line tidak punya target bulan ini">
                                Tanpa target
                              </span>
                            ) : d.dates.length ? (
                              `${days} hari`
                            ) : d.legacyDays ? (
                              `${d.legacyDays} hari`
                            ) : (
                              '—'
                            )}
                          </span>
                          {canEdit && (
                            <button
                              type="button"
                              className="btn"
                              aria-haspopup="dialog"
                              aria-label={`Atur tanggal kerja ${code}`}
                              disabled={!ready || busy}
                              onClick={() => setOpenDates(code)}
                            >
                              Atur tanggal
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td>{!off && d.qty !== '' && !zero && days > 0 ? fmt(Number(d.qty) / days) : '—'}</td>
                    <td>
                      {canEdit && !off ? (
                        <input
                          aria-label={`Catatan ${code}`}
                          maxLength={130}
                          value={d.note}
                          disabled={!ready || busy}
                          onChange={(e) => edit(id, { note: e.target.value })}
                        />
                      ) : (
                        (!off && d.note) || '—'
                      )}
                    </td>
                    {canEdit && <td>{off ? null : undo(id)}</td>}
                  </tr>,
                ];
                return rows;
              })}
            </tbody>
          </table>
        </div>
        {!filteredLines.length && !error ? <p>{ready ? 'Tidak ada line yang cocok.' : 'Memuat target…'}</p> : null}
        {openDates && lines.has(openDates) && !inactive.has(openDates) && (
          <WorkDatesPicker
            key={openDates}
            period={period}
            lineCode={openDates}
            siteLabel={siteName(site)}
            dates={value('line:' + openDates).dates}
            calendarDates={calendarDates}
            disabled={!canEdit || !ready || busy}
            onChange={(dates) => edit('line:' + openDates, { dates, legacyDays: null })}
            onClose={() => setOpenDates(null)}
          />
        )}
      </section>
    </>
  );
}

// ---------- Akun ----------
interface UserRec {
  readonly id: number;
  readonly email: string | null;
  readonly display_name: string;
  readonly role: string;
  readonly active: boolean;
  readonly version: number;
  readonly locations: string[] | string;
}
interface RoleRec {
  readonly id: number;
  readonly code: string;
  readonly name: string;
  readonly is_builtin: boolean;
  readonly version: number;
  readonly permissions: string[];
  readonly menus: string[];
}

const locList = (v: string[] | string): string[] => (Array.isArray(v) ? v : String(v).replace(/[{}"]/g, '').split(',').filter(Boolean));

interface RegistrationRec {
  readonly id: number;
  readonly email: string;
  readonly display_name: string;
  readonly department: string | null;
  readonly purpose: string | null;
  readonly created_at: string;
  readonly version: number;
}

/** Antrean pendaftaran mandiri: admin menentukan role & lokasi saat menyetujui, atau menolak dengan catatan. */
export function RegistrationsPanel({ onChange }: { readonly onChange?: () => void }) {
  const regs = useApi<RegistrationRec[]>('/api/v3/access/registrations');
  const roles = useApi<RoleRec[]>('/api/v3/access/roles');
  const [msg, setMsg] = useState<[string, boolean]>(['', false]);
  const [busy, setBusy] = useState<number | null>(null);
  const rows = regs.data ?? [];

  const act = async (rec: RegistrationRec, kind: 'approve' | 'reject', form: HTMLFormElement): Promise<void> => {
    if (busy !== null) return;
    const f = new FormData(form);
    setBusy(rec.id);
    try {
      if (kind === 'approve') {
        if (!f.get('site')) throw new Error('Pilih cakupan lokasi terlebih dahulu.');
        await api.post(`/api/v3/access/registrations/${rec.id}/approve`, {
          role: String(f.get('role') ?? 'viewer'),
          locations: f.get('site') === 'all' ? [...SITES] : [String(f.get('site'))],
          version: rec.version,
        });
        setMsg([`${rec.email} disetujui. Akun sudah bisa dipakai login.`, false]);
      } else {
        const note = String(f.get('note') ?? '').trim();
        await api.post(`/api/v3/access/registrations/${rec.id}/reject`, { ...(note ? { note } : {}), version: rec.version });
        setMsg([`Pendaftaran ${rec.email} ditolak.`, false]);
      }
    } catch (e) {
      setMsg([errText(e, 'Gagal memproses pendaftaran.'), true]);
    } finally {
      setBusy(null);
      regs.reload();
      onChange?.();
    }
  };

  return (
    <>
      <Toast message={msg[0]} error={msg[1]} onClose={() => setMsg(['', false])} />
      {regs.error ? <Feedback msg={regs.error} error /> : null}
      {!regs.loading && !regs.error && rows.length === 0 ? (
        <section className="settings-card">
          <header>
            <div>
              <h3>Pendaftaran</h3>
              <p>Tidak ada pendaftaran yang menunggu persetujuan.</p>
            </div>
          </header>
        </section>
      ) : null}
      {rows.map((rec) => (
        <section className="settings-card" key={rec.id} data-registration={rec.id}>
          <header>
            <div>
              <h3>{rec.display_name}</h3>
              <p>
                {rec.email} · {rec.department ?? '—'} ·{' '}
                {new Date(rec.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
              </p>
            </div>
            <span className="settings-state">Menunggu</span>
          </header>
          <p className="settings-help">
            <b>Kebutuhan:</b> {rec.purpose ?? '—'}
          </p>
          <form onSubmit={(e) => e.preventDefault()}>
            <div className="settings-fields">
              <div className="setting-field">
                <label htmlFor={`reg-role-${rec.id}`}>Role</label>
                <select id={`reg-role-${rec.id}`} name="role" defaultValue="viewer">
                  {(roles.data ?? []).map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="setting-field">
                <label htmlFor={`reg-site-${rec.id}`}>Cakupan lokasi</label>
                <select id={`reg-site-${rec.id}`} name="site" defaultValue="">
                  <option value="">Pilih cakupan lokasi</option>
                  <option value="all">Hirose · Semua lokasi</option>
                  {SITES.map((s) => (
                    <option key={s} value={s}>
                      {siteName(s)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="setting-field">
                <label htmlFor={`reg-note-${rec.id}`}>Catatan penolakan (opsional)</label>
                <input id={`reg-note-${rec.id}`} name="note" type="text" maxLength={300} />
              </div>
            </div>
            <div className="settings-save">
              <button
                className="btn"
                type="button"
                disabled={busy !== null}
                onClick={(e) => void act(rec, 'reject', e.currentTarget.form as HTMLFormElement)}
              >
                Tolak
              </button>
              <button
                className="btn pri"
                type="button"
                disabled={busy !== null}
                onClick={(e) => void act(rec, 'approve', e.currentTarget.form as HTMLFormElement)}
              >
                Setujui
              </button>
            </div>
          </form>
        </section>
      ))}
    </>
  );
}

export function UsersPanel() {
  const visible = visibleSites(useAuth().me);
  const users = useApi<UserRec[]>('/api/v3/access/users');
  const roles = useApi<RoleRec[]>('/api/v3/access/roles');
  const [editing, setEditing] = useState<string | null>(null);
  const [msg, setMsg] = useState<[string, boolean]>(['', false]);
  const rec = users.data?.find((u) => String(u.id) === editing);
  const roleOpts = (roles.data ?? []).map((r) => [r.code, r.name] as const);
  const fields = (SPEC['users'] ?? []).map((f) =>
    f[0] === 'password'
      ? ([f[0], rec ? 'Password baru (kosongkan bila tetap)' : 'Password (min. 10 karakter)', 'password', Boolean(rec)] as Field)
      : f,
  );
  return (
    <>
      <Toast message={msg[0]} error={msg[1]} onClose={() => setMsg(['', false])} />
      {editing ? (
        <Editor
          section="users"
          label="Akun"
          isList
          fields={fields}
          lookups={{ lines: [], products: [], roles: roleOpts }}
          record={
            rec
              ? {
                  id: rec.id,
                  email: rec.email ?? '',
                  name: rec.display_name,
                  role: rec.role,
                  site: locList(rec.locations).length === 3 ? 'all' : (locList(rec.locations)[0] ?? ''),
                }
              : { role: 'viewer', site: visible.length === 1 ? visible[0] : '' }
          }
          onCancel={() => setEditing(null)}
          onSave={async (v) => {
            const pw = String(v['password'] ?? '');
            if (!rec && pw.length < 10) throw new Error('Password minimal 10 karakter.');
            if (rec && pw && pw.length < 10) throw new Error('Password minimal 10 karakter.');
            const selected = visible.length === 1 ? visible[0] : String(v['site'] ?? '');
            // Instance subcont hanya menampilkan 1 lokasi, jadi form tidak boleh menimpa scope akun yang sudah ada.
            const locations =
              rec && visible.length === 1 ? locList(rec.locations) : selected === 'all' ? [...SITES] : selected ? [selected] : [];
            if (!locations.length) throw new Error('Pilih cakupan lokasi terlebih dahulu.');
            try {
              if (rec) {
                await api.patch(`/api/v3/access/users/${rec.id}`, {
                  ...(rec.email !== v['email'] ? { email: v['email'] } : {}),
                  display_name: v['name'],
                  role: v['role'],
                  locations,
                  ...(pw ? { password: pw } : {}),
                  version: rec.version,
                });
              } else {
                await api.post('/api/v3/access/users', {
                  email: String(v['email'] ?? ''),
                  display_name: v['name'],
                  password: pw,
                  role: v['role'],
                  locations,
                });
              }
            } catch (e) {
              throw new Error(errText(e), { cause: e });
            }
            setMsg(['Akun disimpan.', false]);
            setEditing(null);
            users.reload();
          }}
        />
      ) : null}
      <ListTable
        label="Akun"
        rows={(users.data ?? []).map((u) => ({
          id: String(u.id),
          active: u.active,
          title: u.display_name,
          detail: [
            u.email ?? 'Email belum diisi',
            roles.data?.find((r) => r.code === u.role)?.name ?? u.role,
            locList(u.locations).map(siteName).join(', ') || 'Belum ditetapkan',
          ],
        }))}
        onNew={() => setEditing('new')}
        onEdit={setEditing}
        onToggle={(id) => {
          const u = users.data?.find((x) => String(x.id) === id);
          if (!u) return;
          api
            .patch(`/api/v3/access/users/${u.id}`, { active: !u.active, version: u.version })
            .then(
              () => (setMsg([`Akun ${u.email ?? u.display_name} ${u.active ? 'dinonaktifkan' : 'diaktifkan'}.`, false]), users.reload()),
            )
            .catch((e: unknown) => setMsg([errText(e), true]));
        }}
      />
    </>
  );
}

const PERM_LABEL: Readonly<Record<string, string>> = {
  'dashboard.view': 'Lihat dashboard',
  'meeting.use': 'Mode Meeting',
  'dashboard.investigate': 'Detail investigasi (laporan mentah)',
  'linenote.edit': 'Isi & ubah keterangan line tidak jalan',
  'linenote.delete': 'Hapus keterangan line tidak jalan',
  'export.run': 'Ekspor laporan',
  'config.view': 'Lihat konfigurasi',
  'config.edit': 'Ubah konfigurasi',
  'users.manage': 'Kelola akun',
  'registrations.manage': 'Pendaftaran (setujui/tolak)',
  'permissions.view': 'Lihat Hak akses',
  'roles.manage': 'Kelola Role',
  'devices.manage': 'Kelola perangkat kiosk',
  'audit.view': 'Lihat audit log',
  'sales.view': 'Lihat Sales (harga & omzet)',
  'sales.edit': 'Ubah harga & kurs Sales (khusus pusat)',
};

/** Menu efektif sebuah role: daftar kosong = semua menu yang diizinkan izinnya. */
function menuSummary(r: RoleRec): string {
  if (!r.menus.length) return 'Semua sesuai izin';
  return (
    MENU_OPTIONS.filter(([id]) => id !== 'settings' && r.menus.includes(id))
      .map(([, name]) => name)
      .join(', ') || '—'
  );
}

export function PermissionsPanel() {
  const roles = useApi<RoleRec[]>('/api/v3/access/roles');
  const list = roles.data ?? [];
  return (
    <section className="settings-card">
      <header>
        <h3>Hak akses per role</h3>
        <span className="settings-state">Diperiksa server</span>
      </header>
      <p className="settings-help">Atur hak akses role bawaan dan custom melalui tab Kelola Role.</p>
      <p className="settings-help">
        Akses juga dibatasi cakupan lokasi akun. Pengaturan global, role, pendaftaran, audit, sinkronisasi, dan ubah harga/kurs hanya untuk
        akun dengan cakupan semua lokasi.
      </p>
      <div className="settings-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Izin</th>
              {list.map((r) => (
                <th scope="col" key={r.code}>
                  {r.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Menu yang tampil</th>
              {list.map((r) => (
                <td key={r.code}>{menuSummary(r)}</td>
              ))}
            </tr>
            {Object.entries(PERM_LABEL).map(([p, l]) => (
              <tr key={p}>
                <th scope="row">{l}</th>
                {list.map((r) => (
                  <td key={r.code}>
                    {r.permissions.includes(p) ||
                    (p === 'config.view' && r.permissions.includes('config.edit')) ||
                    (p === 'sales.view' && r.permissions.includes('sales.edit'))
                      ? '✓'
                      : '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------- Custom Role (port rolePanel) ----------
function RoleSettingsAccess({ role }: { readonly role: RoleRec | null }) {
  const has = (p: string) => role?.permissions.includes(p) ?? false;
  const writePermissions = ['config.edit', 'users.manage', 'registrations.manage', 'permissions.view', 'roles.manage', 'devices.manage'];
  const wasEditor = writePermissions.some(has);
  const [level, setLevel] = useState(wasEditor ? 'edit' : has('config.view') || has('audit.view') ? 'view' : 'none');
  return (
    <section>
      <h3>Settings</h3>
      <label className="fld">
        Akses Settings
        <select name="settingsLevel" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="none" disabled={role?.code === 'admin'}>
            Tanpa akses
          </option>
          <option value="view" disabled={role?.code === 'admin'}>
            Hanya lihat
          </option>
          <option value="edit">Lihat dan edit</option>
        </select>
      </label>
      {level !== 'none' && (
        <>
          {level === 'edit' &&
            writePermissions.map((p) => (
              <label className="ck" key={p}>
                {PERM_LABEL[p]}
                <input
                  type="checkbox"
                  name="settingsPermission"
                  value={p}
                  defaultChecked={has(p) || (p === 'config.edit' && !wasEditor)}
                  disabled={role?.code === 'admin' && (p === 'users.manage' || p === 'roles.manage')}
                />
              </label>
            ))}
          <label className="ck">
            Lihat konfigurasi produksi
            <input
              type="checkbox"
              name="settingsPermission"
              value="config.view"
              defaultChecked={has('config.view') || has('config.edit') || (!wasEditor && !has('audit.view'))}
            />
          </label>
          <label className="ck">
            {PERM_LABEL['audit.view']}
            <input type="checkbox" name="settingsPermission" value="audit.view" defaultChecked={has('audit.view')} />
          </label>
        </>
      )}
      {role?.code === 'admin' && <small>Admin selalu dapat mengelola akun dan role.</small>}
    </section>
  );
}

export function RolesPanel() {
  const { can, refresh, me } = useAuth();
  const roles = useApi<RoleRec[]>('/api/v3/access/roles');
  const audit = useApi<{ id: number; at: string; action: string; target: string | null }[]>(
    can('audit.view') ? '/api/v3/access/audit?limit=100' : null,
  );
  const [edit, setEdit] = useState<RoleRec | null>(null);
  const [msg, setMsg] = useState<[string, boolean]>(['', false]);
  const [roleToDelete, setRoleToDelete] = useState<{ code: string; name: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const groups: [string, readonly (readonly [string, string])[]][] = [
    ['Dashboard', MENU_OPTIONS.slice(0, 3)],
    ['Produksi', MENU_OPTIONS.slice(3, 7)],
    ['Laporan & administrasi', MENU_OPTIONS.slice(7).filter(([key]) => key !== 'settings')],
  ];
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const label = String(f.get('label') ?? '').trim();
    const menus = f.getAll('menus').map(String);
    for (const key of edit?.menus ?? []) if (!MENU_OPTIONS.some(([id]) => id === key)) menus.push(key);
    if (!label) return setMsg(['Isi nama role.', true]);
    const level = String(f.get('settingsLevel'));
    const settings = f.getAll('settingsPermission').map(String);
    if (edit?.code === 'admin') settings.push('users.manage', 'roles.manage');
    if (level === 'edit' && !settings.some((p) => !['config.view', 'audit.view'].includes(p)))
      return setMsg(['Pilih bagian Settings yang boleh diubah.', true]);
    if (level !== 'none' && !settings.length) return setMsg(['Pilih bagian Settings yang boleh dilihat.', true]);
    if (settings.length) menus.push('settings');
    if (!menus.length) return setMsg(['Pilih minimal satu menu.', true]);
    const code =
      edit?.code ??
      (label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) ||
        `role-${Date.now().toString(36)}`);
    const access = resolveRoleAccess(menus, [...f.getAll('permission').map(String), ...settings]);
    api
      .put(`/api/v3/access/roles/${code}`, { name: label, ...access, ...(edit ? { version: edit.version } : {}) })
      .then(() => {
        setMsg([`Role ${label} disimpan.`, false]);
        setEdit(null);
        setRevision((n) => n + 1);
        if (me?.role === code) void refresh().catch(() => undefined);
        roles.reload();
        audit.reload();
      })
      .catch((err: unknown) => setMsg([errText(err), true]));
  };
  const roleLog = (audit.data ?? []).filter((a) => a.action.startsWith('role.') || a.action.startsWith('device.'));
  return (
    <>
      <Toast message={msg[0]} error={msg[1]} onClose={() => setMsg(['', false])} />
      <div className="velvet-role-layout">
        <aside className="velvet-role-list">
          <h2>Roles &amp; Permissions</h2>
          {(roles.data ?? []).map((r) => (
            <div className="sec" key={r.code}>
              <div>
                <b>{r.name}</b>
                <div className="sb">{r.is_builtin ? 'Role bawaan' : 'Role custom'}</div>
              </div>
              <div className="act">
                <button
                  className="btn"
                  type="button"
                  data-role-edit={r.code}
                  disabled={r.code === 'admin' && me?.role !== 'admin'}
                  onClick={() => setEdit(r)}
                >
                  Edit
                </button>
                {!r.is_builtin && (
                  <button
                    className="btn"
                    type="button"
                    data-role-delete={r.code}
                    onClick={() => setRoleToDelete({ code: r.code, name: r.name })}
                  >
                    Hapus
                  </button>
                )}
              </div>
            </div>
          ))}
        </aside>
        <section className="card">
          <h2>{edit ? `Edit role · ${edit.name}` : 'Buat role'}</h2>
          <form id="custom-role-form" key={`${edit?.code ?? 'new'}-${revision}`} onSubmit={submit}>
            <label className="fld">
              Nama role
              <input required name="label" maxLength={60} defaultValue={edit?.name ?? ''} />
            </label>
            <div className="velvet-perms">
              {groups.map(([title, items]) => (
                <section key={title}>
                  <h3>{title}</h3>
                  {items.map(([id, n]) => (
                    <label className="ck" key={id}>
                      {n}
                      <input
                        type="checkbox"
                        name="menus"
                        value={id}
                        defaultChecked={Boolean(
                          edit &&
                          (!edit.menus.length || edit.menus.includes(id)) &&
                          (id === 'sales' || edit.permissions.includes('dashboard.view')) &&
                          (id !== 'export' || edit.permissions.includes('export.run')) &&
                          (id !== 'sales' || edit.permissions.includes('sales.view')),
                        )}
                      />
                    </label>
                  ))}
                </section>
              ))}
              <section>
                <h3>Fitur dashboard</h3>
                {['meeting.use', 'dashboard.investigate', 'linenote.edit', 'linenote.delete'].map((p) => (
                  <label className="ck" key={p}>
                    {PERM_LABEL[p]}
                    <input
                      type="checkbox"
                      name="permission"
                      value={p}
                      defaultChecked={edit ? edit.permissions.includes(p) : p === 'meeting.use'}
                    />
                  </label>
                ))}
              </section>
              <section>
                <h3>Sales</h3>
                {['sales.edit'].map((p) => (
                  <label className="ck" key={p}>
                    {PERM_LABEL[p]}
                    <input type="checkbox" name="permission" value={p} defaultChecked={edit ? edit.permissions.includes(p) : false} />
                  </label>
                ))}
                <small>
                  Untuk melihat Sales cukup centang menu Sales. Mengubah harga/kurs hanya berlaku untuk akun dengan cakupan semua lokasi.
                </small>
              </section>
              <RoleSettingsAccess role={edit} />
            </div>
            {edit && (
              <button className="btn" type="button" onClick={() => setEdit(null)}>
                Batal
              </button>
            )}
            <button className="btn velvet-action">Simpan role</button>
          </form>
        </section>
      </div>
      {can('audit.view') && (
        <section className="card velvet-audit">
          <h2>Audit Log · Role &amp; Perangkat</h2>
          {roleLog.length ? (
            roleLog.slice(0, 20).map((x) => (
              <p key={x.id}>
                {x.action}
                {x.target ? ` · ${x.target}` : ''}
                <br />
                <small>{new Date(x.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</small>
              </p>
            ))
          ) : (
            <p>Belum ada perubahan role atau perangkat.</p>
          )}
        </section>
      )}
      <ConfirmDialog
        open={!!roleToDelete}
        title="Hapus role?"
        description={`Role ${roleToDelete?.name ?? ''} akan dihapus. Pengguna yang memakai role tersebut mungkin kehilangan akses.`}
        onCancel={() => setRoleToDelete(null)}
        onConfirm={() => {
          const role = roleToDelete;
          setRoleToDelete(null);
          if (!role) return;
          void api
            .del(`/api/v3/access/roles/${encodeURIComponent(role.code)}`)
            .then(() => {
              setMsg([`Role ${role.name} dihapus.`, false]);
              roles.reload();
              audit.reload();
            })
            .catch((err: unknown) => setMsg([errText(err), true]));
        }}
      />
    </>
  );
}

// ---------- Device Management (port devicePanel) ----------
const deviceScreens = { line: 'Per Line', hub: 'TV Departemen · Master Dashboard Utama', executive: 'TV Departemen · Executive' } as const;
type DeviceScreen = keyof typeof deviceScreens;

interface Devices {
  readonly devices: readonly {
    id: number;
    name: string;
    location: string | null;
    line_code: string | null;
    screen: DeviceScreen;
    last_seen_at: string | null;
    revoked_at: string | null;
  }[];
  readonly pending: readonly {
    id: number;
    line_code: string | null;
    screen: DeviceScreen;
    device_name: string | null;
    expires_at: string;
  }[];
}

export function DevicesPanel({ lines }: { readonly lines: readonly string[] }) {
  const global = visibleSites(useAuth().me).length > 1;
  const [screen, setScreen] = useState<DeviceScreen>('line');
  const dev = useApi<Devices>('/api/v3/access/devices');
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [msg, setMsg] = useState<[string, boolean]>(['', false]);
  const [revoking, setRevoking] = useState<number | null>(null);
  const [deviceToRevoke, setDeviceToRevoke] = useState<Devices['devices'][number] | null>(null);
  const revoked = (dev.data?.devices ?? []).filter((d) => d.revoked_at);
  const stamp = (value: string) => new Date(value).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
  const screenLabel = (d: { screen: DeviceScreen; line_code: string | null }) =>
    d.screen === 'line' ? (d.line_code ?? 'Per Line') : deviceScreens[d.screen];
  const revoke = async (d: Devices['devices'][number]) => {
    if (revoking !== null) return;
    setRevoking(d.id);
    try {
      await api.post(`/api/v3/access/devices/${d.id}/revoke`);
      setMsg([`Akses ${d.name} (#${d.id}) dicabut.`, false]);
    } catch (err) {
      setMsg([errText(err), true]);
    } finally {
      dev.reload();
      setRevoking(null);
    }
  };
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    api
      .post<{ code: string; expiresAt: string }>('/api/v3/access/devices/pairing-codes', {
        ...(screen === 'line' ? {} : { location: 'internal' }),
        screen,
        line_code: screen === 'line' ? String(f.get('line') ?? '') || undefined : undefined,
        name: String(f.get('name') ?? '').trim(),
      })
      .then((r) => (setCode(r.data), dev.reload()))
      .catch((err: unknown) => setMsg([errText(err), true]));
  };
  return (
    <>
      <Toast message={msg[0]} error={msg[1]} onClose={() => setMsg(['', false])} />
      <section className="card">
        <h2>{global ? 'Daftarkan iPad atau TV Departemen' : 'Daftarkan iPad'}</h2>
        <p className="sb">Masukkan kode sekali pakai di layar login perangkat melalui tombol Hubungkan perangkat.</p>
        <form id="device-form" onSubmit={submit}>
          <label className="fld">
            Nama perangkat
            <input name="name" required maxLength={80} />
          </label>
          <label className="fld">
            Tampilan perangkat
            <select
              value={screen}
              onChange={(e) => {
                setScreen(e.target.value as DeviceScreen);
                setCode(null);
              }}
            >
              {Object.entries(deviceScreens)
                .filter(([key]) => global || key === 'line')
                .map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          {screen === 'line' && (
            <label className="fld">
              Line
              <select name="line" required>
                {lines.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="btn velvet-action">Generate pairing code</button>
        </form>
        {code ? (
          <p className="settings-feedback" role="status">
            Kode pairing:{' '}
            <strong style={{ fontSize: 20, letterSpacing: '.12em' }}>{`${code.code.slice(0, 4)}-${code.code.slice(4)}`}</strong> · berlaku
            sampai {new Date(code.expiresAt).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' })}. Kode hanya ditampilkan sekali.
          </p>
        ) : null}
      </section>
      <section className="settings-card settings-list">
        <h2>Perangkat terdaftar</h2>
        {dev.error && (
          <p role="alert">
            {dev.error}{' '}
            <button className="btn" onClick={dev.reload}>
              Muat ulang
            </button>
          </p>
        )}
        {dev.loading && <p role="status">Memuat perangkat…</p>}
        {dev.data && (
          <>
            <div className="settings-table">
              <table aria-label="Perangkat aktif dan menunggu pairing">
                <thead>
                  <tr>
                    <th>Perangkat</th>
                    <th>Tampilan</th>
                    <th>Status</th>
                    <th>Waktu (WIB)</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {dev.data.devices
                    .filter((d) => !d.revoked_at)
                    .map((d) => (
                      <tr key={d.id}>
                        <th scope="row">
                          {d.name} <small>#{d.id}</small>
                        </th>
                        <td>{screenLabel(d)}</td>
                        <td>Akses aktif</td>
                        <td>{d.last_seen_at ? 'Terakhir diakses ' + stamp(d.last_seen_at) : 'Belum diakses'}</td>
                        <td>
                          <button
                            className="btn"
                            type="button"
                            data-device-revoke={d.id}
                            disabled={revoking !== null || dev.loading}
                            onClick={() => setDeviceToRevoke(d)}
                          >
                            Cabut akses
                          </button>
                        </td>
                      </tr>
                    ))}
                  {dev.data.pending.map((p) => (
                    <tr key={'pending-' + p.id}>
                      <th scope="row">{p.device_name ?? 'Perangkat baru'}</th>
                      <td>{screenLabel(p)}</td>
                      <td>Menunggu pairing</td>
                      <td>Kode berlaku sampai {stamp(p.expires_at)}</td>
                      <td>—</td>
                    </tr>
                  ))}
                  {!dev.data.devices.some((d) => !d.revoked_at) && !dev.data.pending.length && (
                    <tr>
                      <td colSpan={5}>Belum ada perangkat aktif atau menunggu pairing.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {revoked.length > 0 && (
              <details>
                <summary>Riwayat akses dicabut ({revoked.length})</summary>
                <div className="settings-table">
                  <table aria-label="Riwayat akses dicabut">
                    <thead>
                      <tr>
                        <th>Perangkat</th>
                        <th>Tampilan</th>
                        <th>Dicabut pada (WIB)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {revoked.map((d) => (
                        <tr key={d.id}>
                          <th scope="row">
                            {d.name} <small>#{d.id}</small>
                          </th>
                          <td>{screenLabel(d)}</td>
                          <td>{stamp(d.revoked_at ?? '')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </>
        )}
      </section>
      <ConfirmDialog
        open={!!deviceToRevoke}
        title="Cabut akses perangkat?"
        description={`Akses ${deviceToRevoke?.name ?? ''} akan dicabut. Perangkat perlu dihubungkan ulang untuk digunakan kembali.`}
        confirmLabel="Cabut akses"
        onCancel={() => setDeviceToRevoke(null)}
        onConfirm={() => {
          const device = deviceToRevoke;
          setDeviceToRevoke(null);
          if (device) void revoke(device);
        }}
      />
    </>
  );
}

// ---------- Riwayat & Backup ----------
export function AuditPanel() {
  const { can } = useAuth();
  const { raw, reload } = useConfig();
  const audit = useApi<{ id: number; at: string; actor_type: string; actor_id: number | null; action: string; target: string | null }[]>(
    can('audit.view') ? '/api/v3/access/audit?limit=100' : null,
  );
  const [msg, setMsg] = useState<[string, boolean]>(['', false]);
  const [file, setFile] = useState<File | null>(null);
  const backup = (): void => {
    const data = {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: Object.fromEntries([...raw.entries()].map(([k, v]) => [k, v.value])),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const restore = async (): Promise<void> => {
    if (!file) return setMsg(['Pilih file backup JSON dulu.', true]);
    if (file.size > 1_000_000) return setMsg(['File terlalu besar (maks. 1 MB).', true]);
    let data: { version?: number; settings?: Record<string, unknown> };
    try {
      data = JSON.parse(await file.text()) as typeof data;
    } catch {
      return setMsg(['File bukan JSON yang valid.', true]);
    }
    if (data.version !== 1 || !data.settings || typeof data.settings !== 'object') return setMsg(['Format backup tidak dikenal.', true]);
    const entries = Object.entries(data.settings).filter(
      ([k, v]) => /^(config\.[a-z]+|line_status|line_discovery)$/.test(k) && v && typeof v === 'object',
    );
    if (!entries.length) return setMsg(['Tidak ada pengaturan yang bisa dipulihkan.', true]);
    let ok = 0;
    const failed: string[] = [];
    for (const [k, v] of entries) {
      const version = raw.get(k)?.version;
      try {
        await api.put(`/api/v3/settings/${k}`, { value: v, ...(version ? { version } : {}) });
        ok += 1;
      } catch (e) {
        failed.push(`${k}: ${errText(e)}`);
      }
    }
    reload();
    setMsg([`${ok} pengaturan dipulihkan.${failed.length ? ` Gagal: ${failed.join('; ')}` : ''}`, failed.length > 0]);
  };
  return (
    <>
      <Toast message={msg[0]} error={msg[1]} onClose={() => setMsg(['', false])} />
      {can('config.edit') && (
        <section className="settings-card">
          <header>
            <h3>Backup konfigurasi</h3>
          </header>
          <p className="settings-help">
            Backup berisi pengaturan (Identitas, KPI, Tampilan, Mesin, Produk, Penyebab, Defect, Peringatan, status line). Akun, line,
            target dan kalender ada di database — backup lewat pg_dump.
          </p>
          <div className="settings-backup">
            <button className="btn" type="button" data-setting-backup onClick={backup}>
              <Icon name="dl" size={16} /> Unduh JSON
            </button>
            <label htmlFor="settings-restore">
              Pilih backup JSON
              <input
                id="settings-restore"
                type="file"
                accept=".json,application/json"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <button className="btn pri" type="button" data-setting-restore onClick={() => void restore()}>
              Verifikasi &amp; pulihkan
            </button>
          </div>
        </section>
      )}
      {can('audit.view') && (
        <section className="settings-card">
          <header>
            <h3>Perubahan terbaru</h3>
          </header>
          <div className="settings-table">
            <table>
              <thead>
                <tr>
                  <th>Pengaturan</th>
                  <th>Aksi</th>
                  <th>Akun</th>
                  <th>Waktu</th>
                </tr>
              </thead>
              <tbody>
                {audit.data?.length ? (
                  audit.data.map((r) => (
                    <tr key={r.id}>
                      <th scope="row">{r.target ?? '—'}</th>
                      <td>{r.action}</td>
                      <td>
                        {r.actor_type}
                        {r.actor_id ? ` #${r.actor_id}` : ''}
                      </td>
                      <td>{new Date(r.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4}>{can('audit.view') ? 'Belum ada perubahan.' : 'Butuh izin audit.view.'}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

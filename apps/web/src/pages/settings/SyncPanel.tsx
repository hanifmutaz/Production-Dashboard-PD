// Settings → Sinkronisasi: status pengirim SGP/Systech, pengaturan (jeda, interval, kirim-ulang malam) dan perintah kirim-ulang.
// Pengirim di server subcont membaca semua ini lewat request keluar; tidak ada port masuk di subcont.
import { useEffect, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { siteName } from '../../lib/sites';
import { useApi } from '../../lib/useApi';
import { useSaveSetting } from './Settings';

type Source = 'sgp' | 'systech';
interface SourceControl {
  readonly paused: boolean;
  readonly intervalSec: number;
}
interface SyncControl {
  readonly sgp: SourceControl;
  readonly systech: SourceControl;
  readonly nightly: { readonly enabled: boolean; readonly days: number; readonly hour: number };
}
interface Sender {
  readonly source: Source;
  readonly keyConfigured: boolean;
  readonly paused: boolean;
  readonly lastReceived: string | null;
  readonly lastAccepted: string | null;
  readonly rejectedCount: number;
  readonly lastPolled: string | null;
  readonly stale: boolean;
  readonly window: { readonly from: string; readonly to: string; readonly days: number; readonly missing: readonly string[] };
}
type CommandState = 'pending' | 'running' | 'done' | 'cancelled' | 'expired';
interface Command {
  readonly id: number;
  readonly source: Source;
  readonly from: string;
  readonly to: string;
  readonly state: CommandState;
  readonly days: number;
  readonly received: number;
  readonly requestedAt: string;
}
interface SyncStatus {
  readonly envEnabled: boolean;
  readonly staleAfterSec: number;
  readonly today: string;
  readonly control: SyncControl;
  readonly senders: readonly Sender[];
  readonly commands: readonly Command[];
}

const SOURCES: readonly Source[] = ['sgp', 'systech'];
const STATE_LABEL: Readonly<Record<CommandState, string>> = {
  pending: 'Menunggu pengirim',
  running: 'Berjalan',
  done: 'Selesai',
  cancelled: 'Dibatalkan',
  expired: 'Kedaluwarsa',
};

const errText = (e: unknown, fallback: string): string => (e instanceof ApiError || e instanceof Error ? e.message : fallback);
const when = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'medium' }) : '—';
const shiftDate = (date: string, days: number): string =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

function senderState(s: Sender): string {
  if (!s.keyConfigured) return 'Kunci belum diisi';
  if (s.paused) return 'Dijeda';
  if (!s.lastAccepted) return 'Belum pernah menerima';
  return s.stale ? 'Terlambat' : 'Normal';
}

export function SyncPanel() {
  const { can } = useAuth();
  const canEdit = can('config.edit');
  const status = useApi<SyncStatus>('/api/v3/sync-control');
  const save = useSaveSetting();
  const [draft, setDraft] = useState<SyncControl | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<[string, boolean]>(['', false]);
  const [target, setTarget] = useState<'all' | Source>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const reload = status.reload;
  useEffect(() => {
    const id = setInterval(reload, 15000);
    return () => clearInterval(id);
  }, [reload]);

  const data = status.data;
  if (!data) return <p>{status.error || 'Memuat status sinkronisasi…'}</p>;
  const control = draft ?? data.control;
  const dirty = draft !== null;
  const setSource = (source: Source, patch: Partial<SourceControl>): void =>
    setDraft({ ...control, [source]: { ...control[source], ...patch } });
  const setNightly = (patch: Partial<SyncControl['nightly']>): void => setDraft({ ...control, nightly: { ...control.nightly, ...patch } });
  const num = (v: string, fallback: number): number => (v.trim() !== '' && Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : fallback);

  const run = async (action: () => Promise<string>): Promise<void> => {
    setBusy(true);
    try {
      setMessage([await action(), false]);
    } catch (e) {
      setMessage([errText(e, 'Gagal.'), true]);
    } finally {
      reload();
      setBusy(false);
    }
  };
  const saveControl = () =>
    run(async () => {
      await save('sync.control', control as unknown as Record<string, unknown>);
      setDraft(null);
      return 'Pengaturan tersimpan. Pengirim membaca perubahan pada siklus berikutnya.';
    });
  const sendRange = (source: 'all' | Source, start: string, end: string) =>
    run(async () => {
      await api.post('/api/v3/sync-control/commands', { source, from: start, to: end });
      return `Perintah kirim-ulang ${start} s/d ${end} dibuat. Pengirim menjalankannya pada siklus berikutnya.`;
    });
  const cancel = (id: number) =>
    run(async () => {
      await api.del(`/api/v3/sync-control/commands/${id}`);
      return `Perintah #${id} dibatalkan.`;
    });

  const quick = (days: number): void => {
    setFrom(shiftDate(data.today, -(days - 1)));
    setTo(data.today);
  };
  return (
    <>
      <section className="settings-card settings-list">
        <header>
          <h3>Status pengirim</h3>
          <button type="button" className="btn" disabled={status.loading} onClick={reload}>
            Muat ulang
          </button>
        </header>
        <p className="settings-help">
          Penerimaan sync secara keseluruhan: <strong>{data.envEnabled ? 'Aktif' : 'Nonaktif'}</strong> (SUBCONT_ENABLED di .env server
          Hirose; mengubahnya perlu restart). Data dianggap terlambat bila tidak ada kiriman diterima selama{' '}
          {Math.round(data.staleAfterSec / 60)} menit.
        </p>
        <div className="settings-table">
          <table>
            <thead>
              <tr>
                <th>Lokasi</th>
                <th>Status</th>
                <th>Data terakhir diterima</th>
                <th>Pengirim terakhir aktif</th>
                <th>Hari kosong</th>
                <th>Ditolak</th>
              </tr>
            </thead>
            <tbody>
              {data.senders.map((s) => (
                <tr key={s.source}>
                  <th scope="row">{siteName(s.source)}</th>
                  <td>{senderState(s)}</td>
                  <td>{when(s.lastAccepted)}</td>
                  <td>{when(s.lastPolled)}</td>
                  <td data-tip={s.window.missing.join(', ')}>
                    {s.window.missing.length} dari {s.window.days} hari
                  </td>
                  <td>{s.rejectedCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="settings-help">
          “Pengirim terakhir aktif” kosong berarti server subcont belum memakai versi pengirim yang membaca pengaturan ini (pengirim lama
          tetap berjalan dengan pengaturan di .env-nya).
        </p>
      </section>

      <section className="settings-card settings-list">
        <header>
          <h3>Pengaturan pengirim</h3>
          {canEdit && (
            <button type="button" className="btn pri" disabled={busy || !dirty} onClick={() => void saveControl()}>
              {busy ? 'Menyimpan…' : 'Simpan pengaturan'}
            </button>
          )}
        </header>
        <div className="settings-table">
          <table>
            <thead>
              <tr>
                <th>Lokasi</th>
                <th>Jeda pengiriman</th>
                <th>Interval (detik)</th>
              </tr>
            </thead>
            <tbody>
              {SOURCES.map((source) => (
                <tr key={source}>
                  <th scope="row">{siteName(source)}</th>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Jeda pengiriman ${siteName(source)}`}
                      checked={control[source].paused}
                      disabled={!canEdit || busy}
                      onChange={(e) => setSource(source, { paused: e.target.checked })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      aria-label={`Interval ${siteName(source)} (detik)`}
                      min={10}
                      max={3600}
                      style={{ width: '6rem' }}
                      value={control[source].intervalSec}
                      disabled={!canEdit || busy}
                      onChange={(e) => setSource(source, { intervalSec: num(e.target.value, 60) })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="settings-tabs">
          <label>
            <input
              type="checkbox"
              checked={control.nightly.enabled}
              disabled={!canEdit || busy}
              onChange={(e) => setNightly({ enabled: e.target.checked })}
            />{' '}
            Kirim ulang otomatis tiap malam
          </label>
          <label>
            Jumlah hari{' '}
            <input
              type="number"
              min={1}
              max={62}
              style={{ width: '5rem' }}
              value={control.nightly.days}
              disabled={!canEdit || busy || !control.nightly.enabled}
              onChange={(e) => setNightly({ days: num(e.target.value, 31) })}
            />
          </label>
          <label>
            Setelah jam (WIB){' '}
            <input
              type="number"
              min={0}
              max={23}
              style={{ width: '5rem' }}
              value={control.nightly.hour}
              disabled={!canEdit || busy || !control.nightly.enabled}
              onChange={(e) => setNightly({ hour: num(e.target.value, 2) })}
            />
          </label>
        </div>
        <p className="settings-help">
          Kirim ulang malam mengirim N hari terakhir sekali per hari, supaya koreksi data lama ikut tersinkron. Jeda menghentikan pengiriman
          data dan perintah; pengirim tetap membaca pengaturan ini sehingga bisa dilanjutkan dari sini.
        </p>
      </section>

      <section className="settings-card settings-list">
        <header>
          <h3>Kirim ulang data</h3>
        </header>
        {canEdit && (
          <div className="settings-tabs">
            <select
              aria-label="Lokasi kirim ulang"
              value={target}
              disabled={busy}
              onChange={(e) => setTarget(e.target.value as 'all' | Source)}
            >
              <option value="all">Semua lokasi</option>
              {SOURCES.map((s) => (
                <option key={s} value={s}>
                  {siteName(s)}
                </option>
              ))}
            </select>
            <input
              type="date"
              aria-label="Tanggal awal"
              value={from}
              max={data.today}
              disabled={busy}
              onChange={(e) => setFrom(e.target.value)}
            />
            <input
              type="date"
              aria-label="Tanggal akhir"
              value={to}
              max={data.today}
              disabled={busy}
              onChange={(e) => setTo(e.target.value)}
            />
            <button type="button" className="btn" disabled={busy} onClick={() => quick(7)}>
              7 hari
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => quick(31)}>
              31 hari
            </button>
            <button type="button" className="btn pri" disabled={busy || !from || !to} onClick={() => void sendRange(target, from, to)}>
              Kirim ulang
            </button>
          </div>
        )}
        {canEdit && data.senders.some((s) => s.window.missing.length > 0) && (
          <div className="settings-tabs">
            {data.senders
              .filter((s) => s.window.missing.length > 0 && s.keyConfigured)
              .map((s) => (
                <button
                  key={s.source}
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    void sendRange(s.source, s.window.missing[0] as string, s.window.missing[s.window.missing.length - 1] as string)
                  }
                >
                  Isi hari kosong {siteName(s.source)} ({s.window.missing.length})
                </button>
              ))}
          </div>
        )}
        {message[0] ? (
          <p className="settings-feedback" role={message[1] ? 'alert' : 'status'} {...(message[1] ? { 'data-error': '' } : {})}>
            {message[0]}
          </p>
        ) : null}
        <p className="settings-help">
          Maksimal 62 hari per perintah, tidak boleh melewati hari ini. Pengirim menjalankan berurutan (±2 detik per hari). Perintah selesai
          otomatis setelah semua hari di rentang diterima ulang; yang tidak selesai dalam 24 jam ditandai kedaluwarsa.
        </p>
        <div className="settings-table">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Lokasi</th>
                <th>Rentang</th>
                <th>Status</th>
                <th>Progres</th>
                <th>Dibuat</th>
                {canEdit && <th>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {data.commands.map((c) => (
                <tr key={c.id}>
                  <th scope="row">{c.id}</th>
                  <td>{siteName(c.source)}</td>
                  <td>
                    {c.from} s/d {c.to}
                  </td>
                  <td>{STATE_LABEL[c.state]}</td>
                  <td>
                    {c.received} / {c.days} hari
                  </td>
                  <td>{when(c.requestedAt)}</td>
                  {canEdit && (
                    <td>
                      {c.state === 'pending' || c.state === 'running' ? (
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          aria-label={`Batalkan perintah ${c.id}`}
                          onClick={() => void cancel(c.id)}
                        >
                          Batal
                        </button>
                      ) : null}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!data.commands.length ? <p>Belum ada perintah kirim-ulang.</p> : null}
      </section>
    </>
  );
}

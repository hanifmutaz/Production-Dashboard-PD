// Impor target per line: tempel dari Excel atau pilih file CSV → pratinjau di server → terapkan.
// Parsing di klien hanya untuk kenyamanan; server memvalidasi ulang setiap baris.
import { useState } from 'react';
import {
  buildTargetTemplate,
  formatDateRanges,
  parseTargetImport,
  TARGET_IMPORT_MAX_ROWS,
  type TargetImportError,
  type TargetTemplateLine,
} from '@v3/shared';
import { api, ApiError } from '../../lib/api';
import { fmt } from '../../lib/format';

type Status = 'create' | 'update' | 'unchanged' | 'error';
interface Values {
  readonly target: number;
  readonly work_days: number;
  readonly work_dates?: readonly string[];
  readonly note: string;
}
interface Item {
  readonly line_code: string;
  readonly status: Status;
  readonly message?: string;
  readonly before?: Values;
  readonly after?: Values;
}
interface ImportResult {
  readonly applied: boolean;
  readonly summary: Readonly<Record<Status, number>>;
  readonly items: readonly Item[];
}

const STATUS_LABEL: Readonly<Record<Status, string>> = { create: 'Baru', update: 'Diubah', unchanged: 'Sama', error: 'Dilewati' };

interface Props {
  readonly year: number;
  readonly month: number;
  readonly site: string;
  readonly templateLines: readonly TargetTemplateLine[];
  /** Ada isian belum disimpan di tabel / data belum siap: impor ditahan agar tidak saling menimpa. */
  readonly blocked: string;
  readonly onApplied: () => void;
}

export function TargetImport({ year, month, site, templateLines, blocked, onApplied }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [clientErrors, setClientErrors] = useState<readonly TargetImportError[]>([]);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<[string, boolean]>(['', false]);
  const period = `${year}-${String(month).padStart(2, '0')}`;

  const reset = (): void => {
    setResult(null);
    setClientErrors([]);
    setMessage(['', false]);
  };
  const downloadTemplate = (): void => {
    const blob = new Blob([buildTargetTemplate(templateLines)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `template-target-line-${site}-${period}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const pickFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    reset();
    if (/\.xlsx?$/i.test(file.name)) {
      setMessage(['File Excel belum bisa dibaca langsung. Simpan sebagai CSV, atau salin sel di Excel lalu tempel di kotak teks.', true]);
      return;
    }
    if (file.size > 512 * 1024) {
      setMessage(['File terlalu besar (maksimal 512 KB).', true]);
      return;
    }
    setFileName(file.name);
    setText(await file.text());
  };
  const send = async (apply: boolean): Promise<void> => {
    const parsed = parseTargetImport(text, { year, month });
    setClientErrors(parsed.errors);
    if (!parsed.rows.length) {
      setResult(null);
      setMessage([
        parsed.errors.length
          ? 'Tidak ada baris yang bisa diproses. Periksa galat di bawah.'
          : 'Tidak ada baris berisi target. Isi kolom target dulu.',
        true,
      ]);
      return;
    }
    if (parsed.rows.length > TARGET_IMPORT_MAX_ROWS) {
      setMessage([`Maksimal ${TARGET_IMPORT_MAX_ROWS} baris per impor.`, true]);
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<ImportResult>('/api/v3/planning/line/import', {
        year,
        month,
        apply,
        rows: parsed.rows.map(({ line_code, target, work_days, work_dates, note }) => ({
          line_code,
          target,
          ...(work_days !== undefined ? { work_days } : {}),
          ...(work_dates !== undefined ? { work_dates } : {}),
          ...(note !== undefined ? { note } : {}),
        })),
      });
      const data = res.data;
      if (!data) throw new Error('Respons server kosong.');
      if (apply) {
        const s = data.summary;
        setMessage([`Impor selesai: ${s.create} baru, ${s.update} diubah, ${s.unchanged} sama, ${s.error} dilewati.`, s.error > 0]);
        setResult(null);
        setText('');
        setFileName('');
        onApplied();
      } else {
        setResult(data);
        setMessage(['', false]);
      }
    } catch (e) {
      setMessage([e instanceof ApiError || e instanceof Error ? e.message : 'Impor gagal.', true]);
    } finally {
      setBusy(false);
    }
  };

  const writable = result ? result.summary.create + result.summary.update : 0;
  return (
    <div className="target-import">
      <div className="settings-tabs">
        <button type="button" className="btn" onClick={downloadTemplate} disabled={!templateLines.length}>
          Unduh template (.csv)
        </button>
        <button type="button" className="btn" aria-pressed={open} onClick={() => setOpen(!open)}>
          {open ? 'Tutup impor' : 'Impor target'}
        </button>
      </div>
      {open && (
        <div className="settings-card" style={{ marginTop: '0.5rem' }}>
          <p className="settings-help">
            Bulan target: <strong>{period}</strong>. Unduh template, isi kolom <code>target</code> dan <code>tanggal_kerja</code> (nomor
            tanggal di bulan ini, mis. <code>1–5, 8, 25–31</code> atau <code>1 sd 20</code>), lalu tempel isinya di sini atau pilih file
            CSV. Hari kerja = jumlah tanggal. Isi target <code>0</code> untuk line yang tidak punya target (tanggal boleh kosong). Baris
            dengan target kosong dilewati; tanggal kosong mempertahankan tanggal lama / kalender kerja. Impor menimpa target yang sudah ada.
          </p>
          {blocked ? (
            <p className="settings-feedback" role="status">
              {blocked}
            </p>
          ) : null}
          <textarea
            aria-label="Data target (tempel dari Excel atau CSV)"
            rows={6}
            style={{ width: '100%', fontFamily: 'monospace' }}
            placeholder={'line_code;target;tanggal_kerja;note\nL01;30000;1–5, 8–20;revisi\nL02;0;;tidak jalan bulan ini'}
            value={text}
            disabled={busy}
            onChange={(e) => {
              setText(e.target.value);
              setFileName('');
              reset();
            }}
          />
          <div className="settings-tabs">
            <input
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/plain"
              aria-label="Pilih file CSV"
              disabled={busy}
              onChange={(e) => void pickFile(e.target.files?.[0])}
            />
            {fileName ? <span>{fileName}</span> : null}
            <button type="button" className="btn" disabled={busy || !text.trim() || Boolean(blocked)} onClick={() => void send(false)}>
              {busy && !result ? 'Memeriksa…' : 'Pratinjau'}
            </button>
            <button
              type="button"
              className="btn pri"
              disabled={busy || !result || writable === 0 || Boolean(blocked)}
              onClick={() => void send(true)}
            >
              {busy && result ? 'Menerapkan…' : `Terapkan${result ? ` (${writable} baris)` : ''}`}
            </button>
          </div>
          {message[0] ? (
            <p className="settings-feedback" role={message[1] ? 'alert' : 'status'} {...(message[1] ? { 'data-error': '' } : {})}>
              {message[0]}
            </p>
          ) : null}
          {clientErrors.length > 0 && (
            <ul className="settings-feedback" role="alert" data-error="">
              {clientErrors.slice(0, 20).map((e) => (
                <li key={`${e.row}-${e.message}`}>
                  {e.row > 0 ? `Baris ${e.row}: ` : ''}
                  {e.message}
                </li>
              ))}
              {clientErrors.length > 20 ? <li>…dan {clientErrors.length - 20} galat lain.</li> : null}
            </ul>
          )}
          {result && (
            <>
              <p className="settings-help">
                {result.summary.create} baru · {result.summary.update} diubah · {result.summary.unchanged} sama · {result.summary.error}{' '}
                dilewati
                {clientErrors.length ? ` · ${clientErrors.length} baris file ditolak sebelum dikirim` : ''}
              </p>
              <div className="settings-table" style={{ overflow: 'auto', maxHeight: '40vh' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Line</th>
                      <th>Status</th>
                      <th>Target</th>
                      <th>Tanggal kerja</th>
                      <th>Keterangan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.items.map((i) => (
                      <tr key={i.line_code}>
                        <th scope="row">{i.line_code}</th>
                        <td>{STATUS_LABEL[i.status]}</td>
                        <td>
                          {i.before && i.before.target !== i.after?.target ? `${fmt(i.before.target)} → ` : ''}
                          {i.after ? fmt(i.after.target) : '—'}
                        </td>
                        <td>
                          {!i.after
                            ? '—'
                            : i.after.target === 0 && !i.after.work_dates?.length
                              ? 'Tanpa target'
                              : i.after.work_dates?.length
                                ? `${i.after.work_days} hari (tgl ${formatDateRanges(i.after.work_dates)})`
                                : `${i.after.work_days} hari (kalender kerja)`}
                        </td>
                        <td>{i.message ?? (i.after?.note || '')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

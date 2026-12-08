// Impor harga / kurs Sales: tempel dari Excel atau pilih file CSV → pratinjau di server → terapkan.
// Parsing di klien hanya untuk kenyamanan; server memvalidasi ulang setiap baris dan menjaga riwayat harga.
import { useState } from 'react';
import { buildFxTemplate, buildPriceTemplate, parseFxImport, parsePriceImport, SALES_IMPORT_MAX_ROWS, type ImportError } from '@v3/shared';
import { Chp } from '../components/common';
import { api, ApiError } from '../lib/api';
import { MON } from '../lib/format';

type Status = 'create' | 'update' | 'unchanged' | 'error';
interface PriceItem {
  readonly clNo: string;
  readonly effectiveFrom: string;
  readonly currency: string;
  readonly price: number;
  readonly status: Status;
  readonly message?: string;
}
interface FxItem {
  readonly currency: string;
  readonly year: number;
  readonly month: number;
  readonly after: number;
  readonly before?: number;
  readonly status: Status;
  readonly message?: string;
}
interface ImportResult<T> {
  readonly applied: boolean;
  readonly summary: Readonly<Partial<Record<Status, number>>>;
  readonly items: readonly T[];
}

const STATUS_LABEL: Readonly<Record<Status, string>> = { create: 'Baru', update: 'Diubah', unchanged: 'Sama / dilewati', error: 'Ditolak' };
const SHOW_MAX = 200;

function download(name: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const tone = (s: Status): 'ok' | 'bad' | 'wa' => (s === 'error' ? 'bad' : s === 'update' ? 'wa' : 'ok');

interface BaseProps {
  readonly onApplied: () => void;
}
interface PriceProps extends BaseProps {
  readonly kind: 'price';
  readonly location: string;
  readonly today: string;
  /** Produk yang belum ber-harga: mengisi template. */
  readonly products: readonly { clNo: string; name?: string | undefined }[];
}
interface FxProps extends BaseProps {
  readonly kind: 'fx';
  readonly year: number;
  /** Kurs IDR yang sudah ada tahun ini (bulan → kurs): mengisi template. */
  readonly existing: ReadonlyMap<number, number>;
}

export function SalesImport(props: PriceProps | FxProps) {
  const isPrice = props.kind === 'price';
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [currency, setCurrency] = useState('JPY');
  // Harga yen biasanya berdesimal bertitik ("30.548" = ¥30,548); rupiah biasanya bulat dengan titik sebagai ribuan.
  const [dotIsDecimal, setDotIsDecimal] = useState(true);
  const [effectiveFrom, setEffectiveFrom] = useState(props.kind === 'price' ? props.today : '');
  const [clientErrors, setClientErrors] = useState<readonly ImportError[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [result, setResult] = useState<ImportResult<PriceItem | FxItem> | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<[string, boolean]>(['', false]);

  const reset = (): void => {
    setResult(null);
    setClientErrors([]);
    setSkipped(0);
    setMessage(['', false]);
  };
  const edit = (next: string): void => {
    setText(next);
    reset(); // isi berubah → pratinjau lama tidak berlaku lagi
  };
  const template = (): void => {
    if (props.kind === 'price') {
      download(`template-harga-${props.location}.csv`, buildPriceTemplate(props.products, { currency, effectiveFrom }));
    } else {
      download(`template-kurs-IDR-${props.year}.csv`, buildFxTemplate('IDR', props.year, props.existing));
    }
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
    const parsed = props.kind === 'price' ? parsePriceImport(text, { currency, effectiveFrom, dotIsDecimal }) : parseFxImport(text);
    setClientErrors(parsed.errors);
    setSkipped(parsed.skipped);
    if (!parsed.rows.length) {
      setResult(null);
      setMessage([
        parsed.errors.length
          ? 'Tidak ada baris yang bisa diproses. Periksa galat di bawah.'
          : `Tidak ada baris berisi ${isPrice ? 'harga' : 'kurs'}. Isi kolomnya dulu.`,
        true,
      ]);
      return;
    }
    if (parsed.rows.length > SALES_IMPORT_MAX_ROWS) {
      setMessage([`Maksimal ${SALES_IMPORT_MAX_ROWS} baris per impor. Bagi file jadi beberapa bagian.`, true]);
      return;
    }
    setBusy(true);
    try {
      const url = props.kind === 'price' ? '/api/v3/sales/prices/import' : '/api/v3/sales/fx/import';
      const rows = parsed.rows.map(({ row: _row, ...rest }) => rest);
      const res = await api.post<ImportResult<PriceItem | FxItem>>(
        url,
        props.kind === 'price' ? { location: props.location, apply, rows } : { apply, rows },
      );
      const data = res.data;
      if (!data) throw new Error('Respons server kosong.');
      if (apply) {
        const s = data.summary;
        setMessage([
          `Impor selesai: ${s.create ?? 0} baru, ${s.update ?? 0} diubah, ${s.unchanged ?? 0} sama/dilewati, ${s.error ?? 0} ditolak.`,
          (s.error ?? 0) > 0,
        ]);
        setResult(null);
        setText('');
        setFileName('');
        props.onApplied();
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

  const writable = result ? (result.summary.create ?? 0) + (result.summary.update ?? 0) : 0;
  const title = isPrice ? 'Impor harga (CSV / tempel dari Excel)' : 'Impor kurs (CSV / tempel dari Excel)';
  return (
    <div className="target-import" style={{ marginTop: 10 }}>
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {title}
      </button>
      {open && (
        <div style={{ marginTop: 10 }}>
          <p className="sb">
            {isPrice
              ? 'Kolom: cl_no, harga, mata_uang, berlaku_mulai. Mata uang dan tanggal boleh kosong: dipakai isian di bawah. Baris dengan harga kosong dilewati.'
              : 'Kolom: mata_uang, bulan (mis. 2026-11), kurs (Yen untuk 1 satuan mata uang). Baris dengan kurs kosong dilewati.'}{' '}
            Maksimal {SALES_IMPORT_MAX_ROWS} baris per impor.
          </p>
          {isPrice && props.kind === 'price' && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
              <label className="fld">
                Mata uang bawaan
                <select
                  value={currency}
                  onChange={(e) => {
                    setCurrency(e.target.value);
                    setDotIsDecimal(e.target.value === 'JPY');
                    reset();
                  }}
                >
                  <option value="JPY">JPY</option>
                  <option value="IDR">IDR</option>
                </select>
              </label>
              <label className="fld">
                Berlaku mulai (bawaan)
                <input
                  type="date"
                  value={effectiveFrom}
                  onChange={(e) => {
                    setEffectiveFrom(e.target.value);
                    reset();
                  }}
                />
              </label>
              <label className="fld" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={dotIsDecimal}
                  onChange={(e) => {
                    setDotIsDecimal(e.target.checked);
                    reset();
                  }}
                />
                Titik (.) = desimal, mis. 30.548 → 30,548
              </label>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0' }}>
            <button type="button" className="btn" onClick={template}>
              {isPrice ? 'Unduh template (produk belum ber-harga)' : `Unduh template kurs IDR ${props.kind === 'fx' ? props.year : ''}`}
            </button>
            <label className="btn">
              Pilih file CSV
              <input type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(e) => void pickFile(e.target.files?.[0])} />
            </label>
            {fileName && <span className="sb">{fileName}</span>}
          </div>
          <textarea
            aria-label={isPrice ? 'Data harga' : 'Data kurs'}
            value={text}
            onChange={(e) => edit(e.target.value)}
            rows={8}
            style={{ width: '100%', fontFamily: 'monospace' }}
            placeholder={
              isPrice
                ? 'Tempel dari Excel di sini, mis.\nCL-001\t12,5\tJPY\t2026-11-01'
                : 'Tempel dari Excel di sini, mis.\nIDR\t2026-11\t0,0095'
            }
          />
          <div style={{ display: 'flex', gap: 8, margin: '10px 0' }}>
            <button type="button" className="btn" disabled={busy || !text.trim()} onClick={() => void send(false)}>
              Pratinjau
            </button>
            <button type="button" className="btn" disabled={busy || !result || writable === 0} onClick={() => void send(true)}>
              Terapkan {writable ? `(${writable} baris)` : ''}
            </button>
          </div>
          {message[0] && (
            <p role={message[1] ? 'alert' : 'status'} className="sb">
              {message[0]}
            </p>
          )}
          {skipped > 0 && (
            <p className="sb">
              {skipped} baris dilewati karena {isPrice ? 'harga' : 'kurs'} kosong.
            </p>
          )}
          {clientErrors.length > 0 && (
            <ul aria-label="Galat file">
              {clientErrors.slice(0, 50).map((e, i) => (
                <li key={`${e.row}-${i}`}>
                  <Chp t={e.row ? `Baris ${e.row}` : 'File'} tone="bad" /> {e.message}
                </li>
              ))}
              {clientErrors.length > 50 && <li>…dan {clientErrors.length - 50} galat lain.</li>}
            </ul>
          )}
          {result && (
            <>
              <p>
                <Chp t={`${result.summary.create ?? 0} baru`} tone="ok" /> <Chp t={`${result.summary.update ?? 0} diubah`} tone="wa" />{' '}
                <Chp t={`${result.summary.unchanged ?? 0} sama/dilewati`} tone="ok" />{' '}
                <Chp t={`${result.summary.error ?? 0} ditolak`} tone={(result.summary.error ?? 0) > 0 ? 'bad' : 'ok'} />
              </p>
              <div className="tw" style={{ maxHeight: 320, overflow: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      {isPrice ? (
                        <>
                          <th>CL No</th>
                          <th>Berlaku</th>
                          <th>Harga</th>
                        </>
                      ) : (
                        <>
                          <th>Mata uang</th>
                          <th>Bulan</th>
                          <th>Kurs</th>
                        </>
                      )}
                      <th>Status</th>
                      <th>Keterangan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...result.items]
                      .sort((a, b) => Number(b.status === 'error') - Number(a.status === 'error'))
                      .slice(0, SHOW_MAX)
                      .map((it, i) => (
                        <tr key={i}>
                          {'clNo' in it ? (
                            <>
                              <td>{it.clNo}</td>
                              <td>{it.effectiveFrom}</td>
                              <td>
                                {it.price} {it.currency}
                              </td>
                            </>
                          ) : (
                            <>
                              <td>{it.currency}</td>
                              <td>
                                {MON[it.month - 1]} {it.year}
                              </td>
                              <td>{it.before !== undefined && it.before !== it.after ? `${it.before} → ${it.after}` : it.after}</td>
                            </>
                          )}
                          <td>
                            <Chp t={STATUS_LABEL[it.status]} tone={tone(it.status)} />
                          </td>
                          <td>{it.message ?? ''}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {result.items.length > SHOW_MAX && (
                <p className="sb">
                  Menampilkan {SHOW_MAX} dari {result.items.length} baris (yang ditolak diurutkan paling atas).
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// Isi popup "Kenapa tidak jalan?" (Monitoring): alasan manual untuk line yang punya target tetapi tidak ada output
// pada tanggal terpilih. Dirender di dalam <dialog> di shadow root Monitoring (CSS: monitoring-template.css).
import { useState } from 'react';
import { NO_OUTPUT_NOTE_MAX, noOutputReasonError, noOutputReasonLabel, type NoOutputReasonOption } from '@v3/shared';
import { api, ApiError } from '../lib/api';

export interface LineNote {
  readonly line_code: string;
  readonly day: string;
  readonly reason: string;
  readonly note: string;
  readonly version: number;
  readonly updated_by?: string | null;
  readonly updated_at?: string;
}

interface Props {
  readonly line: string;
  readonly day: string;
  readonly dayLabel: string;
  readonly existing: LineNote | null;
  /** Daftar alasan dari Settings (aktif dan nonaktif; yang nonaktif hanya ditampilkan bila sedang terpilih). */
  readonly reasons: readonly NoOutputReasonOption[];
  readonly canEdit: boolean;
  /** Hari sudah lewat dan belum ada alasan. */
  readonly pending: boolean;
  /** Masih perlu alasan? false = output sudah ada, catatan lama hanya ditampilkan agar bisa dihapus. */
  readonly needed: boolean;
  /** Tersimpan atau terhapus: parent memuat ulang data dan menutup popup. */
  readonly onSaved: () => void;
  /** Bentrok versi (409): parent memuat ulang data, popup tetap terbuka dengan pesan galat. */
  readonly onConflict: () => void;
}

/** Beri `key` = line|day dari parent agar draft ter-reset saat popup dibuka untuk sel lain. */
export function NoOutputReasonBox({ line, day, dayLabel, existing, reasons, canEdit, pending, needed, onSaved, onConflict }: Props) {
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const invalid = reason ? noOutputReasonError(reason, note, reasons) : 'Pilih alasan terlebih dahulu.';
  const requiresNote = reasons.find((r) => r.code === reason)?.requireNote === true;
  const dirty = reason !== (existing?.reason ?? '') || note.trim() !== (existing?.note ?? '');

  const run = async (op: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await op();
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Gagal menyimpan. Coba lagi.');
      // Konflik versi: muat ulang agar penyimpanan berikutnya memakai versi terbaru.
      if (e instanceof ApiError && e.status === 409) onConflict();
    } finally {
      setBusy(false);
    }
  };

  const save = (): Promise<void> =>
    run(() =>
      api.put('/api/v3/line-notes', {
        line_code: line,
        day,
        reason,
        note: note.trim(),
        ...(existing ? { version: existing.version } : {}),
      }),
    );
  const remove = (): Promise<void> => run(() => api.del(`/api/v3/line-notes?line=${encodeURIComponent(line)}&day=${day}`));

  return (
    <div className="reason-box" id="reason-box">
      {!canEdit ? (
        existing ? (
          <p className="reason-view">
            <b>{noOutputReasonLabel(existing.reason, reasons)}</b>
            {existing.note ? ` — ${existing.note}` : ''}
            {existing.updated_by ? <small> · diisi {existing.updated_by}</small> : null}
          </p>
        ) : (
          <p className="reason-view">Belum ada alasan untuk {dayLabel}.</p>
        )
      ) : (
        <>
          <p>
            {needed
              ? `Target ada tetapi tidak ada output pada ${dayLabel}.${pending ? ' Alasan belum diisi.' : ''}`
              : `Output sudah tercatat pada ${dayLabel}; alasan lama masih tersimpan.`}
          </p>
          <div className="reason-form">
            <fieldset className="reason-options" disabled={busy}>
              <legend>Alasan tidak berjalan</legend>
              <div className="reason-choices">
                {reasons
                  .filter((r) => r.active || r.code === reason)
                  .map((r) => (
                    <label key={r.code} className="reason-choice">
                      <input
                        type="radio"
                        name="no-output-reason"
                        value={r.code}
                        checked={reason === r.code}
                        onChange={() => setReason(r.code)}
                      />
                      <span>{r.active ? r.label : `${r.label} (nonaktif)`}</span>
                    </label>
                  ))}
              </div>
            </fieldset>
            <label htmlFor="reason-note">Catatan{requiresNote ? ' (wajib)' : ' (opsional)'}</label>
            <textarea
              id="reason-note"
              rows={3}
              value={note}
              maxLength={NO_OUTPUT_NOTE_MAX}
              disabled={busy}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Jelaskan kendala dan tindak lanjutnya…"
              aria-describedby="reason-hint"
            />
            <p id="reason-hint" className="reason-hint">
              {invalid ?? 'Alasan siap disimpan.'}{' '}
              <span>
                {note.length}/{NO_OUTPUT_NOTE_MAX}
              </span>
            </p>
            <div className="reason-actions">
              <button type="button" className="btn primary" disabled={busy || !dirty || invalid !== null} onClick={() => void save()}>
                {existing ? 'Perbarui' : 'Simpan'}
              </button>
              {existing ? (
                <button type="button" className="btn" disabled={busy} onClick={() => void remove()}>
                  Hapus
                </button>
              ) : null}
            </div>
          </div>
          {error ? (
            <p className="reason-error" role="alert">
              {error}
            </p>
          ) : null}
          {existing?.updated_by ? <p className="reason-by">Terakhir diisi oleh {existing.updated_by}.</p> : null}
        </>
      )}
    </div>
  );
}

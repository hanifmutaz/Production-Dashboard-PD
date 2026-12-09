// Isi popup "Kenapa tidak jalan?" (Monitoring): alasan manual untuk line yang punya target tetapi tidak ada output
// pada tanggal terpilih. Dirender di dalam <dialog> di shadow root Monitoring (CSS: pages/monitoring/monitoring.css).
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { NO_OUTPUT_NOTE_MAX, noOutputReasonError, noOutputReasonLabel, noOutputShiftLabel, type NoOutputReasonOption } from '@v3/shared';
import { api, ApiError } from '../lib/api';
import { useApi } from '../lib/useApi';

export interface LineNote {
  readonly line_code: string;
  readonly day: string;
  /** 0 = seluruh hari; 1..3 = shift itu saja. */
  readonly shift: number;
  readonly reason: string;
  readonly note: string;
  readonly version: number;
  readonly updated_by?: string | null;
  readonly updated_at?: string;
}

export interface LineNoteHistory {
  readonly id: number;
  readonly action: 'create' | 'update' | 'delete';
  readonly reason: string;
  readonly note: string;
  readonly prev_reason: string | null;
  readonly prev_note: string | null;
  readonly actor: string;
  readonly at: string;
}

interface NoteSuggestion {
  readonly text: string;
  readonly count: number;
}

const MAX_SUGGESTIONS = 6;
const MIN_QUERY = 2;

/** Saran dari catatan yang pernah diisi: awalan kalimat lebih dulu, lalu awalan kata, lalu mengandung; urutan frekuensi dijaga. */
export function matchSuggestions(all: readonly NoteSuggestion[], typed: string): readonly NoteSuggestion[] {
  const q = typed.trim().toLocaleLowerCase('id');
  if (q.length < MIN_QUERY) return [];
  const rank = (text: string): number => {
    const t = text.toLocaleLowerCase('id');
    if (t === q) return -1; // sudah persis sama: tidak perlu disarankan
    if (t.startsWith(q)) return 0;
    if (t.split(/\s+/).some((w) => w.startsWith(q))) return 1;
    return t.includes(q) ? 2 : -1;
  };
  return all
    .map((s, i) => ({ s, i, r: rank(s.text) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, MAX_SUGGESTIONS)
    .map((x) => x.s);
}

const ACTION_LABEL: Readonly<Record<LineNoteHistory['action'], string>> = {
  create: 'Mengisi',
  update: 'Mengubah',
  delete: 'Menghapus',
};

const fmtAt = (iso: string): string =>
  new Date(iso).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });

interface Props {
  readonly line: string;
  readonly day: string;
  /** 0 (default) = seluruh hari; 1..3 = alasan untuk satu shift yang tidak jalan. */
  readonly shift?: number;
  readonly dayLabel: string;
  readonly existing: LineNote | null;
  /** Daftar alasan dari Settings (aktif dan nonaktif; yang nonaktif hanya ditampilkan bila sedang terpilih). */
  readonly reasons: readonly NoOutputReasonOption[];
  /** Boleh isi baru / ubah (izin linenote.edit + lokasi dalam cakupan). */
  readonly canEdit: boolean;
  /** Boleh hapus (izin linenote.delete + lokasi dalam cakupan). Terpisah dari canEdit. */
  readonly canDelete: boolean;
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
export function NoOutputReasonBox({
  line,
  day,
  shift = 0,
  dayLabel,
  existing,
  reasons,
  canEdit,
  canDelete,
  pending,
  needed,
  onSaved,
  onConflict,
}: Props) {
  const uid = useId();
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const [staleDelete, setStaleDelete] = useState<number | null>(null);

  // Saran hanya untuk yang boleh mengetik; riwayat bisa dilihat siapa pun yang bisa membuka popup.
  const suggestionData = useApi<NoteSuggestion[]>(canEdit ? '/api/v3/line-notes/suggestions' : null);
  const history = useApi<LineNoteHistory[]>(
    `/api/v3/line-notes/history?start=${day}&end=${day}&line=${encodeURIComponent(line)}&shift=${shift}`,
  );
  const suggestions = useMemo(() => matchSuggestions(suggestionData.data ?? [], note), [suggestionData.data, note]);
  const listOpen = focused && !busy && suggestions.length > 0;

  const pick = (text: string): void => {
    setNote(text.slice(0, NO_OUTPUT_NOTE_MAX));
    setActive(-1);
  };
  const onNoteKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!listOpen) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a <= 0 ? suggestions.length - 1 : a - 1));
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault(); // Enter hanya memilih saran bila ada yang disorot; selain itu baris baru seperti biasa
      const chosen = suggestions[active];
      if (chosen) pick(chosen.text);
    } else if (e.key === 'Escape') {
      e.stopPropagation(); // jangan menutup popup, hanya daftar saran
      setFocused(false);
    }
  };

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
        ...(shift ? { shift } : {}),
        reason,
        note: note.trim(),
        ...(existing ? { version: existing.version } : {}),
      }),
    );
  const remove = (): Promise<void> =>
    run(async () => {
      try {
        await api.del(`/api/v3/line-notes?line=${encodeURIComponent(line)}&day=${day}&shift=${shift}&version=${existing?.version}`);
      } catch (e) {
        // Catatan sudah diubah/dihapus orang lain: tampilkan isi terbaru sebelum user memutuskan lagi.
        if (e instanceof ApiError && (e.status === 409 || e.status === 404)) {
          setStaleDelete(existing?.version ?? null);
          history.reload();
          if (e.status === 404) onConflict();
        }
        throw e;
      }
    });

  // Setelah hapus ditolak, ganti draft lama dengan isi terbaru begitu data parent selesai dimuat ulang.
  useEffect(() => {
    if (staleDelete === null || existing?.version === staleDelete) return;
    setReason(existing?.reason ?? '');
    setNote(existing?.note ?? '');
    setStaleDelete(null);
  }, [existing, staleDelete]);

  return (
    <div className="reason-box" id={shift ? undefined : 'reason-box'} data-shift={shift}>
      {!canEdit ? (
        existing ? (
          <p className="reason-view">
            <b>{noOutputReasonLabel(existing.reason, reasons)}</b>
            {existing.note ? ` — ${existing.note}` : ''}
            {existing.updated_by ? <small> · diisi {existing.updated_by}</small> : null}
          </p>
        ) : (
          <p className="reason-view">
            Belum ada alasan untuk {shift ? `${noOutputShiftLabel(shift)} · ` : ''}
            {dayLabel}.
          </p>
        )
      ) : (
        <>
          <p>
            {shift
              ? needed
                ? `${noOutputShiftLabel(shift)} tidak jalan pada ${dayLabel}, sementara shift lain menghasilkan output.${pending ? ' Alasan belum diisi.' : ''}`
                : `${noOutputShiftLabel(shift)} sudah tercatat jalan pada ${dayLabel}; alasan lama masih tersimpan.`
              : needed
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
                        name={`no-output-reason-${uid}`}
                        value={r.code}
                        checked={reason === r.code}
                        onChange={() => setReason(r.code)}
                      />
                      <span>{r.active ? r.label : `${r.label} (nonaktif)`}</span>
                    </label>
                  ))}
              </div>
            </fieldset>
            <label htmlFor={`reason-note-${uid}`}>Catatan{requiresNote ? ' (wajib)' : ' (opsional)'}</label>
            <div className="reason-suggest-wrap">
              <textarea
                id={`reason-note-${uid}`}
                rows={3}
                value={note}
                maxLength={NO_OUTPUT_NOTE_MAX}
                disabled={busy}
                onChange={(e) => {
                  setNote(e.target.value);
                  setActive(-1);
                }}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onKeyDown={onNoteKey}
                placeholder="Jelaskan kendala dan tindak lanjutnya…"
                aria-describedby={`reason-hint-${uid}`}
                role="combobox"
                aria-expanded={listOpen}
                aria-controls={`reason-suggest-${uid}`}
                aria-autocomplete="list"
                aria-activedescendant={listOpen && active >= 0 ? `reason-suggest-${uid}-${active}` : undefined}
              />
              {listOpen ? (
                <ul className="reason-suggest" id={`reason-suggest-${uid}`} role="listbox" aria-label="Saran dari catatan sebelumnya">
                  {suggestions.map((s, i) => (
                    <li
                      key={s.text}
                      id={`reason-suggest-${uid}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      data-active={i === active ? '' : undefined}
                      // mousedown (bukan click) + preventDefault: textarea tidak kehilangan fokus sebelum pilihan masuk
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pick(s.text);
                      }}
                    >
                      {s.text}
                      {s.count > 1 ? <small>{s.count}×</small> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <p id={`reason-hint-${uid}`} className="reason-hint">
              {invalid ?? 'Alasan siap disimpan.'}{' '}
              <span>
                {note.length}/{NO_OUTPUT_NOTE_MAX}
              </span>
            </p>
            <div className="reason-actions">
              <button type="button" className="btn primary" disabled={busy || !dirty || invalid !== null} onClick={() => void save()}>
                {existing ? 'Perbarui' : 'Simpan'}
              </button>
              {existing && canDelete ? (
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
      <HistoryList entries={history.data ?? []} loading={history.loading} error={history.error} reasons={reasons} />
    </div>
  );
}

function HistoryList({
  entries,
  loading,
  error,
  reasons,
}: {
  readonly entries: readonly LineNoteHistory[];
  readonly loading: boolean;
  readonly error: string;
  readonly reasons: readonly NoOutputReasonOption[];
}) {
  const label = (code: string): string => noOutputReasonLabel(code, reasons);
  return (
    <section className="reason-history" aria-label="Riwayat perubahan">
      <h3>Riwayat perubahan</h3>
      {error ? (
        <p className="reason-hint">{error}</p>
      ) : loading && !entries.length ? (
        <p className="reason-hint">Memuat riwayat…</p>
      ) : !entries.length ? (
        <p className="reason-hint">Belum ada riwayat.</p>
      ) : (
        <ol>
          {entries.map((h) => (
            <li key={h.id} data-action={h.action}>
              <div>
                <b>{h.actor}</b> {ACTION_LABEL[h.action].toLowerCase()} · <time dateTime={h.at}>{fmtAt(h.at)}</time>
              </div>
              <div>
                {h.action === 'create' ? (
                  <>
                    {label(h.reason)}
                    {h.note ? ` — ${h.note}` : ''}
                  </>
                ) : h.action === 'delete' ? (
                  <>
                    <del>
                      {label(h.reason)}
                      {h.note ? ` — ${h.note}` : ''}
                    </del>
                  </>
                ) : (
                  <>
                    <del>
                      {label(h.prev_reason ?? '')}
                      {h.prev_note ? ` — ${h.prev_note}` : ''}
                    </del>
                    {' → '}
                    {label(h.reason)}
                    {h.note ? ` — ${h.note}` : ''}
                  </>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

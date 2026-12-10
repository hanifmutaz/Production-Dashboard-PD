import type { Report } from '../types';
import { fmt, sumOf } from '../utils/calculations';

interface Props {
  /** Semua laporan shift pada tanggal terpilih (untuk pembanding total). */
  readonly sorted: readonly Report[];
  /** Laporan yang lolos filter shift. */
  readonly selected: readonly Report[];
  readonly shift: number;
  readonly dayLabel: string;
  /** Output line pada tanggal terpilih menurut matriks. */
  readonly actual: number | null;
  /** Laporan shift tidak bisa dibaca (tanpa izin / gagal dimuat); beda dengan memang kosong. */
  readonly blocked: boolean;
}

/** Tab "Output & Shift": produk, CL/MO, dan qty slot per laporan shift. */
export function ProductReportPanel({ sorted, selected, shift, dayLabel, actual, blocked }: Props) {
  const totalShift = sumOf(sorted, (r) => r.actual);
  const difference = totalShift !== null && actual !== null && Math.abs(totalShift - actual) > 0.001;
  return (
    <section className="subpanel detail-table">
      <div className="subhead">
        <h3>Produk dalam Laporan {shift ? `Shift ${shift}` : 'Shift'}</h3>
        <span className="badge">{dayLabel}</span>
      </div>
      {selected.length ? (
        <>
          <div className="hscroll">
            <table>
              <thead>
                <tr>
                  <th>Shift</th>
                  <th>Produk</th>
                  <th>CL No.</th>
                  <th>MO No.</th>
                  <th>QTY slot</th>
                  <th>Actual laporan</th>
                </tr>
              </thead>
              <tbody>
                {selected.flatMap((r, ri) =>
                  r.items.length
                    ? r.items.map(([name, cl, mo, qty], i) => (
                        <tr key={`${ri}-${i}`}>
                          <td>Shift {r.shift ?? '—'}</td>
                          <td>
                            <b>{name ?? '—'}</b>
                          </td>
                          <td>{cl ?? '—'}</td>
                          <td>{mo ?? '—'}</td>
                          <td>{fmt(qty)}</td>
                          <td>{i === 0 ? fmt(r.actual) : '—'}</td>
                        </tr>
                      ))
                    : [
                        <tr key={`${ri}-e`}>
                          <td>Shift {r.shift ?? '—'}</td>
                          <td colSpan={4}>Detail produk kosong</td>
                          <td>{fmt(r.actual)}</td>
                        </tr>,
                      ],
                )}
              </tbody>
            </table>
          </div>
          <p>Actual ditampilkan sekali per laporan shift. QTY slot adalah nilai masing-masing slot produk di laporan.</p>
        </>
      ) : (
        <p>{blocked ? 'Laporan shift tidak tersedia.' : 'Tidak ada detail produk untuk tanggal ini.'}</p>
      )}
      {difference ? (
        <div className="notice">
          Total laporan shift {fmt(totalShift)} pcs, matriks {fmt(actual)} pcs. Perlu cek cakupan laporan.
        </div>
      ) : null}
    </section>
  );
}

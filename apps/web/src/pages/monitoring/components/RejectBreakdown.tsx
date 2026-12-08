import type { RejectItem } from '@v3/shared';
import { fmt, oneDecimal } from '../utils/calculations';

interface Props {
  readonly rejects: readonly RejectItem[];
  readonly dayLabel: string;
  readonly loading: boolean;
}

/** Breakdown jenis defect (reject) pada tanggal terpilih. */
export function RejectBreakdown({ rejects, dayLabel, loading }: Props) {
  const total = rejects.reduce((a, r) => a + r.qty, 0);
  const max = Math.max(1, ...rejects.map((r) => r.qty));
  return (
    <div className="loss-panel reject-panel" data-reject-breakdown>
      <div className="subhead">
        <h4>Breakdown Reject</h4>
        <span className="badge">{dayLabel}</span>
      </div>
      {rejects.length ? (
        <table>
          <thead>
            <tr>
              <th>Jenis defect</th>
              <th className="num">Qty</th>
              <th className="num">Porsi</th>
            </tr>
          </thead>
          <tbody>
            {rejects.map(({ name, qty }) => (
              <tr key={name}>
                <td>
                  <span className="loss-name">{name}</span>
                  <span className="loss-track" aria-hidden="true">
                    <i style={{ width: `${Math.max(0, (qty / max) * 100)}%` }}></i>
                  </span>
                </td>
                <td className="num">{fmt(qty)} pcs</td>
                <td className="num">{total > 0 ? `${oneDecimal.format((qty / total) * 100)}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total reject</th>
              <td className="num">{fmt(total)} pcs</td>
              <td className="num">{total > 0 ? '100%' : '—'}</td>
            </tr>
          </tfoot>
        </table>
      ) : (
        <p>{loading ? 'Memuat…' : 'Tidak ada reject tercatat pada tanggal ini.'}</p>
      )}
    </div>
  );
}

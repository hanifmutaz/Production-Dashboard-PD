// Tabel data dashboard: header menempel, kolom bisa diurutkan, pencarian opsional, baris total.
import { useMemo, useState, type ReactNode } from 'react';
import { Icon } from '../lib/icons';

export interface Col<T> {
  readonly id: string;
  readonly label: string;
  readonly align?: 'left' | 'right';
  /** Penjelasan singkat; tampil sebagai tooltip pada judul kolom. */
  readonly tip?: string;
  readonly sort: (row: T) => number | string;
  readonly cell: (row: T) => ReactNode;
  readonly total?: ReactNode;
}

type Dir = 'asc' | 'desc';

export function DataTable<T>({
  rows,
  cols,
  rowKey,
  initialSort,
  searchText,
  searchLabel = 'Cari',
  unit,
  maxHeight = 460,
  emptyText = 'Tidak ada data.',
}: {
  readonly rows: readonly T[];
  readonly cols: readonly Col<T>[];
  readonly rowKey: (row: T) => string;
  readonly initialSort?: { readonly id: string; readonly dir: Dir };
  readonly searchText?: (row: T) => string;
  readonly searchLabel?: string;
  readonly unit?: string;
  readonly maxHeight?: number;
  readonly emptyText?: string;
}) {
  const [sort, setSort] = useState<{ id: string; dir: Dir } | null>(initialSort ?? null);
  const [q, setQ] = useState('');

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = needle && searchText ? rows.filter((r) => searchText(r).toLowerCase().includes(needle)) : [...rows];
    const col = sort ? cols.find((c) => c.id === sort.id) : undefined;
    if (sort && col) {
      const f = sort.dir === 'asc' ? 1 : -1;
      out = out.sort((a, b) => {
        const x = col.sort(a);
        const y = col.sort(b);
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'id', { numeric: true })) * f;
      });
    }
    return out;
  }, [rows, cols, sort, q, searchText]);

  const toggle = (id: string, align: 'left' | 'right'): void =>
    setSort((s) => (s?.id === id ? { id, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { id, dir: align === 'left' ? 'asc' : 'desc' }));

  const hasTotal = cols.some((c) => c.total !== undefined);
  return (
    <div className="dt">
      <div className="dt-bar">
        {searchText ? (
          <label className="dt-search">
            <Icon name="srch" size={15} />
            <input type="search" value={q} placeholder={searchLabel} aria-label={searchLabel} onChange={(e) => setQ(e.target.value)} />
          </label>
        ) : (
          <span />
        )}
        <span className="dt-count" role="status">
          {q.trim() ? `${shown.length} dari ${rows.length}` : rows.length} {unit ?? 'baris'}
        </span>
      </div>
      <div className="dt-scroll" style={{ maxHeight }} tabIndex={0} role="region" aria-label="Tabel data, dapat digulir">
        <table>
          <thead>
            <tr>
              {cols.map((c) => {
                const align = c.align ?? 'right';
                const on = sort?.id === c.id;
                return (
                  <th
                    key={c.id}
                    scope="col"
                    className={`dt-${align}`}
                    aria-sort={on ? (sort?.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  >
                    <button type="button" className="dt-sort" onClick={() => toggle(c.id, align)} {...(c.tip ? { 'data-tip': c.tip } : {})}>
                      <span className={c.tip ? 'dt-has-tip' : undefined}>{c.label}</span>
                      <i className={`dt-arrow${on ? ` ${sort?.dir}` : ''}`} aria-hidden="true" />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={rowKey(r)}>
                {cols.map((c) => (
                  <td key={c.id} className={`dt-${c.align ?? 'right'}`}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
            {shown.length === 0 && (
              <tr className="dt-empty">
                <td colSpan={cols.length}>{emptyText}</td>
              </tr>
            )}
          </tbody>
          {hasTotal && (
            <tfoot>
              <tr>
                {cols.map((c) => (
                  <td key={c.id} className={`dt-${c.align ?? 'right'}`}>
                    {c.total ?? ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

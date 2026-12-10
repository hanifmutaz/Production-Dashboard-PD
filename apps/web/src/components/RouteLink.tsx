import type { AnchorHTMLAttributes } from 'react';
import { useAuth } from '../lib/auth';

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  /** Rute tujuan tanpa '#', mis. `master-internal` atau `line-l01`. */
  readonly to: string;
  /** Untuk tombol: hilangkan sama sekali bila tidak boleh dibuka. Bawaan: tampilkan sebagai teks biasa. */
  readonly hideWhenBlocked?: boolean;
};

/** Tautan internal yang hanya bisa diklik bila role akun boleh membuka tujuannya. */
export function RouteLink({ to, hideWhenBlocked, children, className, style, ...rest }: Props) {
  const { allowed } = useAuth();
  if (allowed(to))
    return (
      <a {...rest} className={className} style={style} href={`#${to}`}>
        {children}
      </a>
    );
  return hideWhenBlocked ? null : <span className={className}>{children}</span>;
}

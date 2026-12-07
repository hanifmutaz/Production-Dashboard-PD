import type { ReactNode } from 'react';
import { Tip } from './Tip';

/** Kompatibilitas: tooltip informasional kini memakai sistem tunggal di Tip.tsx (satu bubble global). */
export function Tooltip({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return <Tip label={label}>{children}</Tip>;
}

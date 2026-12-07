import { useEffect, useState } from 'react';
import type { SalesComputation } from '@v3/shared';
import { api, ApiError } from './api';
import { useAuth } from './auth';

export interface SalesReportData extends SalesComputation {
  readonly location: string;
  readonly start: string;
  readonly end: string;
}

export interface SalesConfig {
  readonly locations: readonly string[];
  readonly canEdit: boolean;
  readonly supported?: readonly string[];
  readonly version?: number | null;
}

export interface PriceRow {
  readonly id: number;
  readonly location: string;
  readonly clNo: string;
  readonly currency: string;
  readonly price: number;
  readonly effectiveFrom: string;
}

export interface FxRow {
  readonly currency: string;
  readonly year: number;
  readonly month: number;
  readonly rateToJpy: number;
  readonly version: number;
}

export type Cur = 'JPY' | 'IDR';

const nf = (v: number, digits = 0): string => v.toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** ¥1.234 / Rp1.234.000 (dibulatkan; nilai asli tetap utuh di server). */
export function money(v: number, cur: Cur): string {
  return cur === 'JPY' ? `¥${nf(v)}` : `Rp${nf(v)}`;
}

export const pcsFmt = (v: number): string => nf(v);

/** Harga per pcs bisa pecahan (mis. 0,35): tampilkan sampai 4 desimal tanpa nol di belakang. */
export function unitPrice(v: number, currency: string): string {
  const s = v.toLocaleString('id-ID', { maximumFractionDigits: 4 });
  return currency === 'JPY' ? `¥${s}` : currency === 'IDR' ? `Rp${s}` : `${s} ${currency}`;
}

/**
 * Menu Sales hanya muncul bila server mengizinkan (sales.view dan irisan scope akun ∩ lokasi aktif tidak kosong).
 * 403/404 (tidak diizinkan / instance subcont tanpa route) = 'none'. Keputusan akhir tetap di server.
 */
export function useSalesAccess(): {
  readonly state: 'idle' | 'loading' | 'ok' | 'none';
  readonly config: SalesConfig | null;
  reload(): void;
} {
  const { me, can } = useAuth();
  const eligible = me?.kind === 'user' && can('sales.view');
  const [state, setState] = useState<{ s: 'idle' | 'loading' | 'ok' | 'none'; config: SalesConfig | null }>({ s: 'idle', config: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!eligible) {
      setState({ s: 'idle', config: null });
      return;
    }
    let live = true;
    setState((p) => ({ ...p, s: 'loading' }));
    api
      .get<SalesConfig>('/api/v3/sales/config')
      .then((env) => live && setState(env.data ? { s: 'ok', config: env.data } : { s: 'none', config: null }))
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setState({ s: 'none', config: null });
        else setState({ s: 'none', config: null });
      });
    return () => {
      live = false;
    };
  }, [eligible, tick]);
  return { state: state.s, config: state.config, reload: () => setTick((n) => n + 1) };
}

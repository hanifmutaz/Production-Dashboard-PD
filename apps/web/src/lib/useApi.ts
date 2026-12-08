import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type Envelope } from './api';

export interface ApiState<T> {
  readonly data: T | null;
  readonly status: string;
  readonly error: string;
  readonly loading: boolean;
  reload(): void;
}

/**
 * GET data; url null = tidak memuat. Data selalu milik url yang sedang aktif: begitu url berganti (atau jadi null)
 * data lama tidak ditampilkan lagi dan responsnya diabaikan. reload()/refreshKey pada url yang sama
 * mempertahankan data selama memuat, supaya layar kiosk tidak berkedip.
 */
export function useApi<T>(url: string | null, refreshKey?: string): ApiState<T> {
  const [state, setState] = useState<{ url: string | null; env: Envelope<T> | null; error: string; loading: boolean }>({
    url,
    env: null,
    error: '',
    loading: url !== null,
  });
  const seq = useRef(0);
  // reload() yang dipegang closure lama tetap memuat url terbaru, bukan url saat closure dibuat.
  const latestUrl = useRef(url);
  latestUrl.current = url;
  const load = useCallback(() => {
    const target = latestUrl.current;
    const id = (seq.current += 1);
    if (target === null) {
      setState({ url: null, env: null, error: '', loading: false });
      return;
    }
    setState((s) => ({ url: target, env: s.url === target ? s.env : null, error: '', loading: true }));
    api
      .get<T>(target)
      .then((env) => {
        if (id === seq.current) setState({ url: target, env, error: '', loading: false });
      })
      .catch((e: unknown) => {
        if (id === seq.current)
          setState({ url: target, env: null, error: e instanceof ApiError ? e.message : 'Data gagal dimuat.', loading: false });
      });
  }, []);
  useEffect(load, [load, url, refreshKey]);
  // Pada render pertama setelah url berganti, effect belum jalan: state masih milik url lama, jangan dipakai.
  const current = state.url === url;
  return {
    data: current ? (state.env?.data ?? null) : null,
    status: current ? (state.env?.status ?? '') : '',
    error: current ? state.error : '',
    loading: current ? state.loading : url !== null,
    reload: load,
  };
}

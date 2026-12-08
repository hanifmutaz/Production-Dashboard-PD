import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Pasang shadow root pada elemen host; CSS template Monitoring hanya hidup di dalamnya. */
export function useShadowRoot(): [RefObject<HTMLDivElement | null>, ShadowRoot | null] {
  const ref = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sr = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    setRoot(sr);
  }, []);
  return [ref, root];
}

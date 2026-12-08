import { useEffect, useRef } from 'react';

/** Tablet landscape kiosk sizing; leaves desktop and portrait layouts untouched. */
export function useKioskAutoFit() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const vv = window.visualViewport;
        const width = vv?.width ?? window.innerWidth;
        const height = vv?.height ?? window.innerHeight;
        const landscape = width > height;
        const tablet = width <= 1366 && (window.matchMedia('(pointer: coarse)').matches || document.body.classList.contains('kiosk'));
        const enabled = landscape && tablet;
        root.classList.toggle('ln-autofit', enabled);
        root.style.removeProperty('--kiosk-scale');
        root.style.removeProperty('--kiosk-height');
        root.style.removeProperty('--kiosk-header');
        if (!enabled) return;

        // visualViewport is the visible CSS-pixel area after Safari chrome/keyboard.
        // Do not subtract safe areas twice; env() handles them in CSS.
        const rect = root.getBoundingClientRect();
        const availableHeight = Math.max(320, height - Math.max(0, rect.top));
        const header = root.querySelector<HTMLElement>('.lnh');
        const headerHeight = header?.offsetHeight ?? 72;
        const contentHeight = Math.max(220, availableHeight - headerHeight);
        // Fit a readable compact 3-column canvas. Never enlarge above 100%.
        const scale = Math.min(1, width / 1040, contentHeight / 570);
        root.style.setProperty('--kiosk-scale', String(Math.max(0.65, scale)));
        root.style.setProperty('--kiosk-height', `${availableHeight}px`);
        root.style.setProperty('--kiosk-header', `${headerHeight}px`);
      });
    };
    update();
    window.addEventListener('resize', update, { passive: true });
    window.addEventListener('orientationchange', update, { passive: true });
    window.visualViewport?.addEventListener('resize', update, { passive: true });
    window.visualViewport?.addEventListener('scroll', update, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('scroll', update);
    };
  }, []);
  return ref;
}

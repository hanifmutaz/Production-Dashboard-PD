import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RouteLink } from './RouteLink';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ allowed: (r: string) => r === 'hub' }) }));

const render = (to: string, hideWhenBlocked = false) =>
  renderToStaticMarkup(createElement(RouteLink, { to, hideWhenBlocked, className: 'btn' }, 'Buka'));

describe('RouteLink', () => {
  it('tautan bila boleh; teks atau hilang bila tidak', () => {
    expect(render('hub')).toBe('<a class="btn" href="#hub">Buka</a>');
    expect(render('master-sgp')).toBe('<span class="btn">Buka</span>');
    expect(render('master-sgp', true)).toBe('');
  });
});

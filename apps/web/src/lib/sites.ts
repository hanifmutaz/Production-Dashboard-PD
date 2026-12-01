// Identitas lokasi dari mockup (LOC): nama & warna. Status On Hold dari API.
export const SITES = ['internal', 'sgp', 'systech'] as const;
export type Site = (typeof SITES)[number];

/** Scope dari sesi server, bukan dari pilihan UI atau status sinkronisasi. */
export function visibleSites(
  me: { readonly locations: readonly string[]; readonly instance?: { readonly site: string } | null } | null,
): Site[] {
  // Instance subcont: hanya lokasi lokal ('internal') yang ada; lokasi lain bukan bagian dari instance ini.
  return SITES.filter((site) => me?.locations.includes(site) && (!me.instance || site === 'internal'));
}

/** Instance subcont memakai kunci 'internal' untuk view ConMas lokalnya, tetapi tampil dengan nama lokasinya. */
let instanceSite: Site | null = null;
export function setInstanceSite(site: string | null | undefined): void {
  instanceSite = site === 'sgp' || site === 'systech' ? site : null;
}

export const SITE_INFO: Readonly<Record<Site, { readonly name: string; readonly color: string }>> = {
  internal: { name: 'Hirose Internal', color: 'var(--acc)' },
  sgp: { name: 'Subcont SGP', color: 'var(--ok)' },
  systech: { name: 'Subcont Systech', color: '#8B7CF6' },
};

export const siteName = (k: string): string => SITE_INFO[k === 'internal' && instanceSite ? instanceSite : (k as Site)]?.name ?? k;

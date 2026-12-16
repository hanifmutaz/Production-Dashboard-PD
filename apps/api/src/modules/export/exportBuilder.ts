// Pembangun baris ekspor per dataset (port DS mockup) dari data nyata ReportingService/ExecutiveService.
import {
  combineProduction,
  deviasi,
  EXPORT_DATASETS,
  parseShiftLabel,
  productionKpi,
  round1,
  summarizeCycleTime,
  type ExportDatasetKey,
  type SalesRow,
} from '@v3/shared';
import type { ExecutiveService } from '../executive/executiveService.js';
import type { ReportingService } from '../reporting/reportingService.js';
import type { Cell } from './exportService.js';

export interface ExportFilters {
  readonly ds: ExportDatasetKey;
  readonly start: string;
  readonly end: string;
  /** Untuk dataset exec: "YYYY-MM". */
  readonly period?: string | undefined;
  readonly locations: readonly string[];
  /** Prefix line dipisah koma/spasi (kosong = semua). */
  readonly lines: string;
  readonly shift: 'all' | '1' | '2' | '3';
  readonly agg: 'day' | 'tot';
}

export type ExportRow = Record<string, Cell>;

/** Sumber data Sales untuk export; tidak ada di instance subcont. */
export interface SalesExportSource {
  rows(location: string, start: string, end: string): Promise<SalesRow[]>;
}

const SALES_STATUS: Readonly<Record<SalesRow['status'], string>> = {
  pasti: 'Pasti',
  harga_kosong: 'Harga belum diisi',
  kurs_kosong: 'Kurs belum diisi',
  campuran: 'Belum teralokasi (change model)',
};

export const SITE_NAME: Readonly<Record<string, string>> = { internal: 'Hirose Internal', sgp: 'Subcont SGP', systech: 'Subcont Systech' };

export function lineMatcher(filter: string): (code: string) => boolean {
  const prefixes = filter
    .toLowerCase()
    .split(/[,\s;]+/)
    .filter(Boolean);
  return (code) => prefixes.length === 0 || prefixes.some((p) => code.toLowerCase().startsWith(p));
}

function shiftMatches(label: string | null, filter: ExportFilters['shift']): boolean {
  return filter === 'all' || String(parseShiftLabel(label)?.shiftNum ?? '') === filter;
}

const shiftName = (label: string | null): string => {
  const p = parseShiftLabel(label);
  return p ? `Shift ${p.shiftNum}` : (label ?? '—');
};

export async function buildExportRows(
  f: ExportFilters,
  root: ReportingService,
  executive: ExecutiveService,
  siteNames: Readonly<Record<string, string>> = SITE_NAME,
  sales?: SalesExportSource,
): Promise<ExportRow[]> {
  const match = lineMatcher(f.lines);
  const sites = f.locations;
  const out: ExportRow[] = [];

  if (f.ds === 'sales') {
    // Per lokasi, tanpa total lintas lokasi (nilai internal = pendapatan, subcont = biaya beli).
    for (const site of sites) {
      for (const r of (await sales?.rows(site, f.start, f.end)) ?? []) {
        if (!match(r.line)) continue;
        out.push({
          tgl: r.date,
          lok: siteNames[site] ?? site,
          line: r.line,
          cl: r.clNo,
          prod: r.product,
          pcs: r.pcs,
          harga: r.price,
          cur: r.currency,
          jpy: r.jpy,
          idr: r.idr,
          status: SALES_STATUS[r.status],
          cand: r.candidates.length ? r.candidates.join(', ') : null,
          jpyMin: r.jpyMin,
          jpyMax: r.jpyMax,
          idrMin: r.idrMin,
          idrMax: r.idrMax,
        });
      }
    }
    return out;
  }

  if (f.ds === 'exec') {
    const [y, m] = (f.period ?? f.start.slice(0, 7)).split('-').map(Number);
    const data = await executive.month(y ?? 0, m ?? 0, f.locations);
    for (const l of data.locations) {
      if (!f.locations.includes(l.tempat) || l.status !== 'ok') continue;
      const running = l.achievement?.targetHariIni ?? null;
      const actual = l.actual;
      out.push({
        period: `${y}-${String(m).padStart(2, '0')}`,
        cutoff: l.daily?.date ?? null,
        day: l.daily?.date ?? null,
        lok: siteNames[l.tempat] ?? l.tempat,
        daily: l.daily?.actual ?? null,
        actual,
        monthly: l.target,
        running: running === null ? null : Math.round(running),
        runningGap: actual !== null && running !== null ? actual - Math.round(running) : null,
        monthlyGap: actual !== null && l.target !== null ? actual - l.target : null,
        days: l.workingDays,
        runningPct: actual !== null && running ? round1((actual / running) * 100) : null,
        monthlyPct: actual !== null && l.target ? round1((actual / l.target) * 100) : null,
      });
    }
    return out;
  }

  for (const site of sites) {
    if ((await root.statusOfSite(site, f.start, f.end)) !== 'ok') continue;
    const reporting = await root.forSite(site);
    const lok = siteNames[site] ?? site;
    if (f.ds === 'loc_day' || f.ds === 'line_day') {
      const { lines, rows } = await reporting.lineMetrics(f.start, f.end, { location: site, perDay: f.agg === 'day' });
      const product = new Map(lines.map((l) => [l.line_code, l.product]));
      const tgl = (d: string | null): string => d ?? `${f.start} s/d ${f.end}`;
      if (f.ds === 'line_day') {
        for (const r of rows.filter((x) => match(x.line) && x.reports > 0)) {
          const kpi = r.basis ? productionKpi(r.basis) : null;
          out.push({
            tgl: tgl(r.date),
            lok,
            line: r.line,
            prod: product.get(r.line) || null,
            pl: r.plan,
            ac: r.actual,
            dev: deviasi(r.plan, r.actual),
            beki: r.bekidoritsu,
            so: r.sogo,
            sh: r.shugyo,
            soPct: kpi ? round1(kpi.sogo) : null,
            shPct: kpi ? round1(kpi.shugyo) : null,
            kiPct: kpi ? round1(kpi.kikai) : null,
            rej: r.reject,
            ppm: r.reject_ppm,
            st: r.stoptime,
            oee: r.oee,
          });
        }
      } else {
        const keys = [...new Set(rows.filter((r) => r.reports > 0).map((r) => r.date ?? ''))].sort();
        for (const key of keys) {
          const day = rows.filter((r) => (r.date ?? '') === key && r.reports > 0);
          const s = (fn: (r: (typeof day)[number]) => number): number => day.reduce((a, r) => a + fn(r), 0);
          const pl = s((r) => r.plan);
          const ac = s((r) => r.actual);
          const rej = s((r) => r.reject);
          // Rasio dihitung SETELAH basis digabung (bukan rata-rata persen antar line), sama seperti dashboard.
          const kpi = productionKpi(combineProduction(day.flatMap((r) => (r.basis ? [r.basis] : []))));
          out.push({
            tgl: tgl(key || null),
            lok,
            pl,
            ac,
            beki: pl > 0 ? round1((ac / pl) * 100) : null,
            so: s((r) => r.sogo),
            sh: s((r) => r.shugyo),
            soPct: day.length ? round1(kpi.sogo) : null,
            shPct: day.length ? round1(kpi.shugyo) : null,
            kiPct: day.length ? round1(kpi.kikai) : null,
            rej,
            ppm: ac + rej > 0 ? Math.round((rej / (ac + rej)) * 1e6) : null,
            st: s((r) => r.stoptime),
            oee: null,
            la: day.length,
          });
        }
      }
    } else if (f.ds === 'line_hour') {
      for (const h of await reporting.hourlyRows(f.start, f.end, site)) {
        if (!match(h.line) || !shiftMatches(h.shift, f.shift)) continue;
        out.push({
          tgl: h.date,
          lok,
          line: h.line,
          shift: shiftName(h.shift),
          jam: h.label,
          pl: h.output_plan,
          ac: h.output_actual,
          dev: h.deviasi,
          pct: h.pencapaian,
        });
      }
    } else if (f.ds === 'line_shift' || f.ds === 'line_product') {
      for (const r of await reporting.reportsForMonth(f.start, f.end, site)) {
        if (!match(r.line) || !shiftMatches(r.shiftLabel, f.shift)) continue;
        const id = { tgl: r.tanggal, lok, line: r.line, shift: shiftName(r.shiftLabel) };
        if (f.ds === 'line_product') {
          // CT per produk (per slot) pada shift ini.
          for (const [prod, cl, mo, qty, swi, act] of r.items) {
            const ct = summarizeCycleTime([{ name: prod, qty, swi, actual: act }]);
            out.push({ ...id, cl, prod, mo, qty, ctSwi: ct.swi, ctAct: ct.actual, ctGap: ct.gapPct });
          }
        } else {
          const pl = r.plan;
          const ac = r.actual;
          // CT per laporan shift (rata-rata berbobot qty bila ada >1 produk). Shift 1 dan 2 selalu baris terpisah.
          const ct = summarizeCycleTime(r.items.map(([name, , , qty, swi, act]) => ({ name, qty, swi, actual: act })));
          out.push({
            ...id,
            pl,
            ac,
            dev: pl !== null && ac !== null ? deviasi(pl, ac) : null,
            beki: pl && ac !== null ? round1((ac / pl) * 100) : null,
            soPct: r.sogo_pct === null ? null : round1(r.sogo_pct),
            shPct: r.shugyo_pct === null ? null : round1(r.shugyo_pct),
            kiPct: r.kikai_pct === null ? null : round1(r.kikai_pct),
            ctSwi: ct.swi,
            ctAct: ct.actual,
            ctGap: ct.gapPct,
          });
        }
      }
    } else if (f.ds === 'stop') {
      const { events } = await reporting.stoptimeDetail(f.start, f.end, { location: site });
      for (const e of events) {
        if (!match(e.line) || !shiftMatches(e.shift, f.shift)) continue;
        out.push({
          no: out.length + 1,
          line: e.line,
          shift: shiftName(e.shift),
          kat: e.kategori,
          sebab: e.masalah,
          dur: e.minute,
          tgl: e.date,
          lok,
        });
      }
    } else if (f.ds === 'rej') {
      for (const e of await reporting.rejectEvents(f.start, f.end, { location: site })) {
        if (!match(e.line) || !shiftMatches(e.shift, f.shift)) continue;
        out.push({ tgl: e.date, lok, line: e.line, shift: shiftName(e.shift), defect: e.name, qty: e.qty });
      }
    }
  }
  const order = EXPORT_DATASETS[f.ds].cols.map((c) => c[0]);
  return out.map((r) => Object.fromEntries(order.map((k) => [k, r[k] ?? null])));
}

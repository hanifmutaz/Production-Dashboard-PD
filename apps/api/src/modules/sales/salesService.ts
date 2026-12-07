import { computeSales, salesRows, type SalesComputation, type SalesRow } from '@v3/shared';
import { canSeeLocation } from '../../http/auth.js';
import { badRequest } from '../../http/errors.js';
import type { LinesRepository } from '../masterData/linesRepository.js';
import type { ConmasRepository } from '../reporting/conmasRepository.js';
import { SALES_SOURCE_LOCATIONS, type SalesRepository } from './salesRepository.js';

export interface SalesReportResult extends SalesComputation {
  readonly location: string;
  readonly start: string;
  readonly end: string;
}

export class SalesService {
  constructor(
    private readonly repo: SalesRepository,
    private readonly conmas: ConmasRepository,
    private readonly lines: LinesRepository,
  ) {}

  /** Lokasi yang boleh dipakai akun ini: lokasi aktif ∩ cakupan akun. Kosong = tidak boleh apa pun. */
  async visibleLocations(accountLocations: readonly string[]): Promise<string[]> {
    return (await this.repo.config()).locations.filter((l) => canSeeLocation(accountLocations, l));
  }

  /** Satu baris per report (bahan export). Nilai tidak diketahui dikosongkan, bukan 0. */
  async rows(location: string, start: string, end: string): Promise<SalesRow[]> {
    if (!(SALES_SOURCE_LOCATIONS as readonly string[]).includes(location)) throw badRequest('Sales untuk lokasi ini belum tersedia');
    const lineCodes = (await this.lines.listActive(location)).map((l) => l.line_code);
    const [reports, prices, fx] = await Promise.all([
      this.conmas.fetchSalesReports(lineCodes, start, end),
      this.repo.prices(location),
      this.repo.fxRates(),
    ]);
    return salesRows(reports, prices, fx);
  }

  /** Sales satu lokasi. Tidak ada total lintas lokasi: nilai internal = pendapatan, subcont = biaya beli. */
  async report(location: string, start: string, end: string): Promise<SalesReportResult> {
    if (!(SALES_SOURCE_LOCATIONS as readonly string[]).includes(location)) throw badRequest('Sales untuk lokasi ini belum tersedia');
    const lineCodes = (await this.lines.listActive(location)).map((l) => l.line_code);
    const [reports, prices, fx] = await Promise.all([
      this.conmas.fetchSalesReports(lineCodes, start, end),
      this.repo.prices(location),
      this.repo.fxRates(),
    ]);
    return { location, start, end, ...computeSales(reports, prices, fx) };
  }
}

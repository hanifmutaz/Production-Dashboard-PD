import { computeSales, type SalesComputation } from '@v3/shared';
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

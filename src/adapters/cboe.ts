import { readFile } from 'node:fs/promises';
import {
  isUtcIsoString,
  toUtcIsoString,
  type CboeIndexReading,
  type CboeSymbol,
  type MarketVolatilitySnapshot,
  type UtcIsoString,
} from '../domain/types.ts';
import { writeJsonAtomic } from './ledger.ts';

export const CBOE_URLS: Readonly<Record<CboeSymbol, string>> = {
  VIX: 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv',
  VIX9D: 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX9D_History.csv',
  VXN: 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VXN_History.csv',
  GVZ: 'https://cdn.cboe.com/api/global/us_indices/daily_prices/GVZ_History.csv',
};

export const DEFAULT_CBOE_CACHE_PATH = '.cache/cboe-cache.json';
export const DEFAULT_CBOE_CACHE_TTL_MINUTES = 360;

const CBOE_SYMBOLS: readonly CboeSymbol[] = ['VIX', 'VIX9D', 'VXN', 'GVZ'];
const TRADING_DAYS_1Y = 252;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const US_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

export interface CboeDailyRow {
  readonly tradeDate: string;
  readonly close: number;
}

export interface LoadCboeVolatilityOptions {
  readonly nowMs: number;
  readonly cachePath?: string;
  readonly cacheTtlMinutes?: number;
  readonly forceRefresh?: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly urls?: Readonly<Partial<Record<CboeSymbol, string>>>;
}

export interface LoadedCboeResult {
  readonly volatility: MarketVolatilitySnapshot | null;
  readonly fromCache: boolean;
  readonly warning: string | null;
}

interface CboeCachePayload {
  readonly schemaVersion: 1;
  readonly fetchedAtUtc: UtcIsoString;
  readonly volatility: MarketVolatilitySnapshot;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCboeSymbol(value: unknown): value is CboeSymbol {
  return value === 'VIX' || value === 'VIX9D' || value === 'VXN' || value === 'GVZ';
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const scaled = Math.abs(value) * factor;
  const rounded = Math.round(scaled + 1e-12) / factor;
  return value < 0 && rounded !== 0 ? -rounded : rounded;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function stripQuotes(cell: string): string {
  const trimmed = cell.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function validateCalendarDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

function parseCboeDate(raw: string): string | null {
  const text = stripQuotes(raw);
  const isoMatch = ISO_DATE_RE.exec(text);
  if (isoMatch !== null) {
    const year = Number.parseInt(isoMatch[1] ?? '', 10);
    const month = Number.parseInt(isoMatch[2] ?? '', 10);
    const day = Number.parseInt(isoMatch[3] ?? '', 10);
    return validateCalendarDate(year, month, day);
  }

  const usMatch = US_DATE_RE.exec(text);
  if (usMatch !== null) {
    const month = Number.parseInt(usMatch[1] ?? '', 10);
    const day = Number.parseInt(usMatch[2] ?? '', 10);
    const year = Number.parseInt(usMatch[3] ?? '', 10);
    return validateCalendarDate(year, month, day);
  }

  return null;
}

export function parseCboeCsv(csvText: string): readonly CboeDailyRow[] {
  const normalized = csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText;
  const lines = normalized.split(/\r?\n/);

  let headerIdx = -1;
  let dateColIdx = 0;
  let closeColIdx = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim() ?? '';
    if (line.length === 0) {
      continue;
    }
    const headers = line.split(',').map((col) => stripQuotes(col).toUpperCase());
    if (headers.length < 2) {
      return [];
    }
    const foundDate = headers.indexOf('DATE');
    dateColIdx = foundDate >= 0 ? foundDate : 0;
    const foundClose = headers.indexOf('CLOSE');
    closeColIdx = foundClose >= 0 ? foundClose : headers.length - 1;
    if (dateColIdx === closeColIdx) {
      return [];
    }
    headerIdx = i;
    break;
  }

  if (headerIdx < 0 || closeColIdx < 0) {
    return [];
  }

  const deduped = new Map<string, number>();

  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const line = lines[i]?.trim() ?? '';
    if (line.length === 0) {
      continue;
    }
    const cols = line.split(',');
    const rawDate = cols[dateColIdx];
    const rawClose = cols[closeColIdx];
    if (rawDate === undefined || rawClose === undefined) {
      continue;
    }

    const tradeDate = parseCboeDate(rawDate);
    if (tradeDate === null) {
      continue;
    }

    const closeText = stripQuotes(rawClose);
    if (closeText.length === 0) {
      continue;
    }
    const closeValue = Number(closeText);
    if (!Number.isFinite(closeValue) || closeValue <= 0) {
      continue;
    }

    deduped.set(tradeDate, closeValue);
  }

  const rows: CboeDailyRow[] = [];
  for (const [tradeDate, close] of deduped.entries()) {
    rows.push({ tradeDate, close });
  }
  rows.sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : a.tradeDate > b.tradeDate ? 1 : 0));
  return rows;
}

function computePercentile1y(rows: readonly CboeDailyRow[], latestClose: number): number | null {
  const windowRows = rows.slice(-TRADING_DAYS_1Y);
  if (windowRows.length < 2) {
    return null;
  }

  let below = 0;
  let equal = 0;
  for (const row of windowRows) {
    if (row.close < latestClose) {
      below += 1;
    } else if (row.close === latestClose) {
      equal += 1;
    }
  }

  const equalExcludingSelf = Math.max(equal - 1, 0);
  const rawPct = ((below + 0.5 * equalExcludingSelf) / (windowRows.length - 1)) * 100;
  return Math.max(0, Math.min(100, Math.round(rawPct)));
}

export function computeCboeReading(
  symbol: CboeSymbol,
  rows: readonly CboeDailyRow[],
): CboeIndexReading | null {
  const latest = rows[rows.length - 1];
  if (latest === undefined) {
    return null;
  }

  const prev = rows.length >= 2 ? rows[rows.length - 2] : undefined;
  const changePct =
    prev !== undefined && prev.close > 0
      ? roundTo(((latest.close - prev.close) / prev.close) * 100, 1)
      : null;

  return {
    symbol,
    close: roundTo(latest.close, 2),
    changePct,
    percentile1y: computePercentile1y(rows, latest.close),
    tradeDate: latest.tradeDate,
  };
}

function formatSummaryReading(
  label: string,
  reading: CboeIndexReading | null,
  includeDetails: boolean,
): string | null {
  if (reading === null) {
    return null;
  }
  const base = `${label} ${reading.close.toFixed(2)}`;
  if (!includeDetails) {
    return base;
  }
  const details: string[] = [];
  if (reading.changePct !== null) {
    const sign = reading.changePct > 0 ? '+' : '';
    details.push(`${sign}${reading.changePct.toFixed(1)}%`);
  }
  if (reading.percentile1y !== null) {
    details.push(`1年${String(reading.percentile1y)}%分位`);
  }
  return details.length > 0 ? `${base}（${details.join('，')}）` : base;
}

export function buildMarketVolatilitySnapshot(readings: {
  readonly vix: CboeIndexReading | null;
  readonly vix9d: CboeIndexReading | null;
  readonly vxn: CboeIndexReading | null;
  readonly gvz: CboeIndexReading | null;
}): MarketVolatilitySnapshot | null {
  const available = [readings.vix, readings.vix9d, readings.vxn, readings.gvz].filter(
    (item): item is CboeIndexReading => item !== null,
  );
  if (available.length === 0) {
    return null;
  }

  let asOfDate = available[0]?.tradeDate ?? '';
  for (const reading of available) {
    if (reading.tradeDate > asOfDate) {
      asOfDate = reading.tradeDate;
    }
  }

  const isTermStructureInverted =
    readings.vix9d !== null && readings.vix !== null && readings.vix9d.close > readings.vix.close;
  const inversionSpread =
    readings.vix9d !== null && readings.vix !== null
      ? roundTo(readings.vix9d.close - readings.vix.close, 2)
      : null;

  const summaryParts = [
    formatSummaryReading('标普 VIX', readings.vix, true),
    formatSummaryReading('纳指 VXN', readings.vxn, false),
    formatSummaryReading('黄金 GVZ', readings.gvz, false),
  ].filter((part): part is string => part !== null);

  if (summaryParts.length === 0 && readings.vix9d !== null) {
    const vix9dPart = formatSummaryReading('超短 VIX9D', readings.vix9d, true);
    if (vix9dPart !== null) {
      summaryParts.push(vix9dPart);
    }
  }

  let summaryZh = summaryParts.join(' | ');
  if (
    isTermStructureInverted &&
    readings.vix9d !== null &&
    readings.vix !== null &&
    inversionSpread !== null
  ) {
    summaryZh = `${summaryZh} | ⚠ 期限结构倒挂 VIX9D ${readings.vix9d.close.toFixed(2)} > VIX ${readings.vix.close.toFixed(2)}（+${inversionSpread.toFixed(2)}）`;
  }

  return {
    asOfDate,
    vix: readings.vix,
    vix9d: readings.vix9d,
    vxn: readings.vxn,
    gvz: readings.gvz,
    isTermStructureInverted,
    inversionSpread,
    summaryZh,
  };
}

function parseCboeIndexReading(raw: unknown): CboeIndexReading | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const symbol = raw['symbol'];
  const close = raw['close'];
  const changePct = raw['changePct'];
  const percentile1y = raw['percentile1y'];
  const tradeDate = raw['tradeDate'];

  if (
    !isCboeSymbol(symbol) ||
    typeof close !== 'number' ||
    !Number.isFinite(close) ||
    (changePct !== null && (typeof changePct !== 'number' || !Number.isFinite(changePct))) ||
    (percentile1y !== null &&
      (typeof percentile1y !== 'number' || !Number.isFinite(percentile1y))) ||
    typeof tradeDate !== 'string' ||
    parseCboeDate(tradeDate) === null
  ) {
    return null;
  }

  return {
    symbol,
    close,
    changePct,
    percentile1y,
    tradeDate,
  };
}

function parseNullableReading(raw: unknown): { readonly ok: true; readonly value: CboeIndexReading | null } | { readonly ok: false } {
  if (raw === null) {
    return { ok: true, value: null };
  }
  const parsed = parseCboeIndexReading(raw);
  if (parsed === null) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

export function parseMarketVolatilitySnapshot(raw: unknown): MarketVolatilitySnapshot | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const asOfDate = raw['asOfDate'];
  const vixRes = parseNullableReading(raw['vix']);
  const vix9dRes = parseNullableReading(raw['vix9d']);
  const vxnRes = parseNullableReading(raw['vxn']);
  const gvzRes = parseNullableReading(raw['gvz']);
  const isTermStructureInverted = raw['isTermStructureInverted'];
  const inversionSpread = raw['inversionSpread'];
  const summaryZh = raw['summaryZh'];

  if (
    typeof asOfDate !== 'string' ||
    parseCboeDate(asOfDate) === null ||
    !vixRes.ok ||
    !vix9dRes.ok ||
    !vxnRes.ok ||
    !gvzRes.ok ||
    typeof isTermStructureInverted !== 'boolean' ||
    (inversionSpread !== null &&
      (typeof inversionSpread !== 'number' || !Number.isFinite(inversionSpread))) ||
    typeof summaryZh !== 'string'
  ) {
    return null;
  }

  return {
    asOfDate,
    vix: vixRes.value,
    vix9d: vix9dRes.value,
    vxn: vxnRes.value,
    gvz: gvzRes.value,
    isTermStructureInverted,
    inversionSpread,
    summaryZh,
  };
}

function parseCboeCache(raw: unknown): CboeCachePayload | null {
  if (!isPlainObject(raw) || raw['schemaVersion'] !== 1) {
    return null;
  }
  const fetchedAtUtc = raw['fetchedAtUtc'];
  const volatility = parseMarketVolatilitySnapshot(raw['volatility']);
  if (typeof fetchedAtUtc !== 'string' || !isUtcIsoString(fetchedAtUtc) || volatility === null) {
    return null;
  }
  return {
    schemaVersion: 1,
    fetchedAtUtc,
    volatility,
  };
}

async function readCboeCacheSafe(cachePath: string): Promise<CboeCachePayload | null> {
  try {
    const text = await readFile(cachePath, 'utf8');
    const json: unknown = JSON.parse(text);
    return parseCboeCache(json);
  } catch {
    return null;
  }
}

async function fetchCsvWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
): Promise<{ readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: string }> {
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.8',
        'User-Agent': 'MacroRadar-NQ-ES-GC/1.0',
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      return {
        ok: false,
        error: `HTTP ${String(response.status)} ${response.statusText}`,
      };
    }
    const text = await response.text();
    return { ok: true, text };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, error: detail };
  }
}

export async function loadCboeVolatility(
  options: LoadCboeVolatilityOptions,
): Promise<LoadedCboeResult> {
  const cachePath = options.cachePath ?? DEFAULT_CBOE_CACHE_PATH;
  const ttlMinutes = options.cacheTtlMinutes ?? DEFAULT_CBOE_CACHE_TTL_MINUTES;
  const cached = await readCboeCacheSafe(cachePath);

  if (cached !== null && options.forceRefresh !== true) {
    const ageMs = options.nowMs - Date.parse(cached.fetchedAtUtc);
    if (ageMs >= 0 && ageMs < ttlMinutes * 60_000) {
      return {
        volatility: cached.volatility,
        fromCache: true,
        warning: null,
      };
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const results = await Promise.all(
    CBOE_SYMBOLS.map(async (symbol) => {
      const url = options.urls?.[symbol] ?? CBOE_URLS[symbol];
      const fetched = await fetchCsvWithTimeout(fetchImpl, url);
      if (!fetched.ok) {
        return { symbol, reading: null, error: `${symbol}: ${fetched.error}` };
      }
      const rows = parseCboeCsv(fetched.text);
      const reading = computeCboeReading(symbol, rows);
      if (reading === null) {
        return { symbol, reading: null, error: `${symbol}: CSV empty or invalid` };
      }
      return { symbol, reading, error: null };
    }),
  );

  const errors: string[] = [];
  let vix: CboeIndexReading | null = null;
  let vix9d: CboeIndexReading | null = null;
  let vxn: CboeIndexReading | null = null;
  let gvz: CboeIndexReading | null = null;

  for (const res of results) {
    if (res.error !== null) {
      errors.push(res.error);
    }
    switch (res.symbol) {
      case 'VIX':
        vix = res.reading;
        break;
      case 'VIX9D':
        vix9d = res.reading;
        break;
      case 'VXN':
        vxn = res.reading;
        break;
      case 'GVZ':
        gvz = res.reading;
        break;
    }
  }

  const volatility = buildMarketVolatilitySnapshot({ vix, vix9d, vxn, gvz });
  if (volatility === null) {
    if (cached !== null) {
      return {
        volatility: cached.volatility,
        fromCache: true,
        warning: `CBOE fetch failed (${errors.join('; ')}); fallback to stale cache from ${cached.fetchedAtUtc}.`,
      };
    }
    return {
      volatility: null,
      fromCache: false,
      warning: `CBOE fetch failed (${errors.join('; ')})`,
    };
  }

  const cachePayload: CboeCachePayload = {
    schemaVersion: 1,
    fetchedAtUtc: toUtcIsoString(options.nowMs),
    volatility,
  };

  try {
    await writeJsonAtomic(cachePath, cachePayload);
  } catch (cacheWriteError: unknown) {
    const detail =
      cacheWriteError instanceof Error ? cacheWriteError.message : String(cacheWriteError);
    errors.push(`Unable to write CBOE cache: ${detail}`);
  }

  return {
    volatility,
    fromCache: false,
    warning: errors.length > 0 ? `CBOE partial warning: ${errors.join('; ')}` : null,
  };
}

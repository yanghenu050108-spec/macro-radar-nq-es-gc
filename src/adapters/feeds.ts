import { readFile } from 'node:fs/promises';
import { classifyRawEvent } from '../domain/instruments.ts';
import { DAY_MS } from '../domain/time.ts';
import {
  isCurrencyCode,
  isUtcIsoString,
  toUtcIsoString,
  type CurrencyCode,
  type FeedSourceName,
  type RawFeedEvent,
  type SnapshotSourceMeta,
  type UtcIsoString,
} from '../domain/types.ts';
import { writeJsonAtomic } from './ledger.ts';

export const FOREX_FACTORY_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
export const TRADINGVIEW_EVENTS_URL = 'https://economic-calendar.tradingview.com/events';
export const DEFAULT_CACHE_PATH = '.cache/feeds-cache.json';
export const DEFAULT_CACHE_TTL_MINUTES = 180;

export type FeedParseResult =
  | {
      readonly ok: true;
      readonly events: readonly RawFeedEvent[];
      readonly skippedCount: number;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

interface FeedsCachePayload {
  readonly schemaVersion: 1;
  readonly fetchedAtUtc: UtcIsoString;
  readonly primary: FeedSourceName;
  readonly secondary: FeedSourceName | null;
  readonly warnings: readonly string[];
  readonly events: readonly RawFeedEvent[];
}

export interface LoadFeedEventsOptions {
  readonly nowMs: number;
  readonly fixturePath?: string;
  readonly cachePath?: string;
  readonly cacheTtlMinutes?: number;
  readonly forceRefresh?: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly ffUrl?: string;
  readonly tvUrlBase?: string;
}

export interface LoadedFeedsResult {
  readonly events: readonly RawFeedEvent[];
  readonly sources: SnapshotSourceMeta;
  readonly fromCache: boolean;
}

const COUNTRY_TO_CURRENCY: Readonly<Record<string, CurrencyCode>> = {
  US: 'USD',
  USA: 'USD',
  EU: 'EUR',
  EZ: 'EUR',
  EMU: 'EUR',
  GB: 'GBP',
  UK: 'GBP',
  JP: 'JPY',
  CN: 'CNY',
  CA: 'CAD',
  AU: 'AUD',
  NZ: 'NZD',
  CH: 'CHF',
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFeedSourceName(value: unknown): value is FeedSourceName {
  return value === 'forexfactory' || value === 'tradingview';
}

function isUpstreamTier(value: unknown): value is RawFeedEvent['upstreamTier'] {
  return value === 'low' || value === 'medium' || value === 'high';
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mapFfImpact(impact: string): RawFeedEvent['upstreamTier'] | null {
  switch (impact.trim().toLowerCase()) {
    case 'high':
      return 'high';
    case 'medium':
      return 'medium';
    case 'low':
      return 'low';
    default:
      return null;
  }
}

export function parseForexFactoryPayload(payload: unknown): FeedParseResult {
  if (!Array.isArray(payload)) {
    return { ok: false, error: 'ForexFactory payload must be a JSON array.' };
  }

  const events: RawFeedEvent[] = [];
  let skippedCount = 0;

  for (const item of payload) {
    if (!isPlainObject(item)) {
      skippedCount += 1;
      continue;
    }

    const titleRaw = item['title'];
    const countryRaw = item['country'];
    const dateRaw = item['date'];
    const impactRaw = item['impact'];

    if (
      typeof titleRaw !== 'string' ||
      typeof countryRaw !== 'string' ||
      typeof dateRaw !== 'string' ||
      typeof impactRaw !== 'string'
    ) {
      skippedCount += 1;
      continue;
    }

    const currency = countryRaw.trim().toUpperCase();
    if (!isCurrencyCode(currency)) {
      skippedCount += 1;
      continue;
    }

    const tier = mapFfImpact(impactRaw);
    if (tier === null) {
      skippedCount += 1;
      continue;
    }

    const utcMs = Date.parse(dateRaw);
    if (Number.isNaN(utcMs)) {
      skippedCount += 1;
      continue;
    }

    const title = titleRaw.trim();
    if (title.length === 0) {
      skippedCount += 1;
      continue;
    }

    events.push({
      utcMs,
      currency,
      title,
      upstreamTier: tier,
      forecast: normalizeOptionalString(item['forecast']),
      previous: normalizeOptionalString(item['previous']),
      actual: normalizeOptionalString(item['actual']),
      source: 'forexfactory',
    });
  }

  return { ok: true, events, skippedCount };
}

function formatTvValue(
  value: unknown,
  scale: unknown,
  unit: unknown,
): string | null {
  if (typeof value === 'string') {
    return normalizeOptionalString(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const scaleSuffix = typeof scale === 'string' ? scale.trim() : '';
    const unitSuffix = typeof unit === 'string' ? unit.trim() : '';
    return `${String(value)}${scaleSuffix}${unitSuffix}`;
  }
  return null;
}

function resolveTvCurrency(item: Record<string, unknown>): CurrencyCode | null {
  const rawCurrency = item['currency'];
  if (typeof rawCurrency === 'string') {
    const upper = rawCurrency.trim().toUpperCase();
    if (isCurrencyCode(upper)) {
      return upper;
    }
  }
  const rawCountry = item['country'];
  if (typeof rawCountry === 'string') {
    const mapped = COUNTRY_TO_CURRENCY[rawCountry.trim().toUpperCase()];
    if (mapped !== undefined) {
      return mapped;
    }
  }
  return null;
}

function mapTvImportance(importance: unknown): RawFeedEvent['upstreamTier'] {
  if (typeof importance !== 'number' || !Number.isFinite(importance)) {
    return 'low';
  }
  if (importance >= 1) {
    return 'high';
  }
  if (importance === 0) {
    return 'medium';
  }
  return 'low';
}

export function parseTradingViewPayload(payload: unknown): FeedParseResult {
  if (!isPlainObject(payload)) {
    return { ok: false, error: 'TradingView payload must be a JSON object.' };
  }
  const rows = payload['result'];
  if (!Array.isArray(rows)) {
    return { ok: false, error: 'TradingView payload is missing result array.' };
  }

  const events: RawFeedEvent[] = [];
  let skippedCount = 0;

  for (const item of rows) {
    if (!isPlainObject(item)) {
      skippedCount += 1;
      continue;
    }

    const titleRaw = item['title'];
    const dateRaw = item['date'];
    if (typeof titleRaw !== 'string' || typeof dateRaw !== 'string') {
      skippedCount += 1;
      continue;
    }

    const currency = resolveTvCurrency(item);
    if (currency === null) {
      skippedCount += 1;
      continue;
    }

    const utcMs = Date.parse(dateRaw);
    if (Number.isNaN(utcMs)) {
      skippedCount += 1;
      continue;
    }

    const title = titleRaw.trim();
    if (title.length === 0) {
      skippedCount += 1;
      continue;
    }

    const scale = item['scale'];
    const unit = item['unit'];

    events.push({
      utcMs,
      currency,
      title,
      upstreamTier: mapTvImportance(item['importance']),
      forecast: formatTvValue(item['forecast'], scale, unit),
      previous: formatTvValue(item['previous'], scale, unit),
      actual: formatTvValue(item['actual'], scale, unit),
      source: 'tradingview',
    });
  }

  return { ok: true, events, skippedCount };
}

function normalizeTitleForDedup(title: string): string {
  return title
    .toLowerCase()
    .replace(/\b(?:m\/m|y\/y|q\/q|mom|yoy|qoq|prelim|final|revised)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildMergeKey(event: RawFeedEvent): string {
  const minuteBucket = Math.floor(event.utcMs / 60_000);
  const classified = classifyRawEvent(event);
  if (classified !== null) {
    return `${String(minuteBucket)}|${event.currency}|rule:${classified.ruleId}|${classified.titleZh}`;
  }
  return `${String(minuteBucket)}|${event.currency}|raw:${normalizeTitleForDedup(event.title)}`;
}

export function mergeFeedEvents(
  ffEvents: readonly RawFeedEvent[],
  tvEvents: readonly RawFeedEvent[],
): readonly RawFeedEvent[] {
  const merged = new Map<string, RawFeedEvent>();

  for (const event of ffEvents) {
    const key = buildMergeKey(event);
    if (!merged.has(key)) {
      merged.set(key, event);
    }
  }

  for (const event of tvEvents) {
    const key = buildMergeKey(event);
    const existing = merged.get(key);
    if (existing === undefined) {
      merged.set(key, event);
      continue;
    }
    merged.set(key, {
      ...existing,
      forecast: existing.forecast ?? event.forecast,
      previous: existing.previous ?? event.previous,
      actual: existing.actual ?? event.actual,
    });
  }

  return [...merged.values()].sort((a, b) => a.utcMs - b.utcMs);
}

function parseRawFeedEventRecord(raw: unknown): RawFeedEvent | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const utcMs = raw['utcMs'];
  const currency = raw['currency'];
  const title = raw['title'];
  const upstreamTier = raw['upstreamTier'];
  const source = raw['source'];

  if (
    typeof utcMs !== 'number' ||
    !Number.isFinite(utcMs) ||
    typeof currency !== 'string' ||
    !isCurrencyCode(currency) ||
    typeof title !== 'string' ||
    !isUpstreamTier(upstreamTier) ||
    !isFeedSourceName(source)
  ) {
    return null;
  }

  const forecast = raw['forecast'] === null ? null : normalizeOptionalString(raw['forecast']);
  const previous = raw['previous'] === null ? null : normalizeOptionalString(raw['previous']);
  const actual = raw['actual'] === null ? null : normalizeOptionalString(raw['actual']);

  return {
    utcMs,
    currency,
    title,
    upstreamTier,
    forecast,
    previous,
    actual,
    source,
  };
}

function parseFeedsCache(raw: unknown): FeedsCachePayload | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (raw['schemaVersion'] !== 1) {
    return null;
  }
  const fetchedAtUtc = raw['fetchedAtUtc'];
  const primary = raw['primary'];
  const secondaryRaw = raw['secondary'];
  const warningsRaw = raw['warnings'];
  const eventsRaw = raw['events'];

  if (
    typeof fetchedAtUtc !== 'string' ||
    !isUtcIsoString(fetchedAtUtc) ||
    !isFeedSourceName(primary) ||
    (secondaryRaw !== null && !isFeedSourceName(secondaryRaw)) ||
    !Array.isArray(warningsRaw) ||
    !Array.isArray(eventsRaw)
  ) {
    return null;
  }

  const warnings: string[] = [];
  for (const w of warningsRaw) {
    if (typeof w !== 'string') {
      return null;
    }
    warnings.push(w);
  }

  const events: RawFeedEvent[] = [];
  for (const item of eventsRaw) {
    const parsed = parseRawFeedEventRecord(item);
    if (parsed === null) {
      return null;
    }
    events.push(parsed);
  }

  return {
    schemaVersion: 1,
    fetchedAtUtc,
    primary,
    secondary: secondaryRaw,
    warnings,
    events,
  };
}

async function readCacheSafe(cachePath: string): Promise<FeedsCachePayload | null> {
  try {
    const text = await readFile(cachePath, 'utf8');
    const json: unknown = JSON.parse(text);
    return parseFeedsCache(json);
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  headers: Readonly<Record<string, string>>,
): Promise<{ readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly error: string }> {
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      return {
        ok: false,
        error: `HTTP ${String(response.status)} ${response.statusText}`,
      };
    }
    const text = await response.text();
    try {
      const data: unknown = JSON.parse(text);
      return { ok: true, data };
    } catch (parseErr: unknown) {
      const detail = parseErr instanceof Error ? parseErr.message : String(parseErr);
      return { ok: false, error: `Invalid JSON response: ${detail}` };
    }
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, error: detail };
  }
}

export async function loadFeedEvents(
  options: LoadFeedEventsOptions,
): Promise<LoadedFeedsResult> {
  if (options.fixturePath !== undefined) {
    const rawText = await readFile(options.fixturePath, 'utf8');
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Fixture file ${options.fixturePath} is not valid JSON: ${detail}`);
    }
    const result = parseForexFactoryPayload(parsedJson);
    if (!result.ok) {
      throw new Error(`Fixture file ${options.fixturePath} failed validation: ${result.error}`);
    }
    return {
      events: result.events,
      sources: {
        primary: 'forexfactory',
        secondary: null,
        fetchedAtUtc: toUtcIsoString(options.nowMs),
        warnings: [],
      },
      fromCache: false,
    };
  }

  const cachePath = options.cachePath ?? DEFAULT_CACHE_PATH;
  const ttlMinutes = options.cacheTtlMinutes ?? DEFAULT_CACHE_TTL_MINUTES;
  const cached = await readCacheSafe(cachePath);

  if (cached !== null && options.forceRefresh !== true) {
    const ageMs = options.nowMs - Date.parse(cached.fetchedAtUtc);
    if (ageMs >= 0 && ageMs < ttlMinutes * 60_000) {
      return {
        events: cached.events,
        sources: {
          primary: cached.primary,
          secondary: cached.secondary,
          fetchedAtUtc: cached.fetchedAtUtc,
          warnings: cached.warnings,
        },
        fromCache: true,
      };
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const ffUrl = options.ffUrl ?? FOREX_FACTORY_URL;
  const tvBase = options.tvUrlBase ?? TRADINGVIEW_EVENTS_URL;

  const fromIso = toUtcIsoString(options.nowMs - DAY_MS);
  const toIso = toUtcIsoString(options.nowMs + 14 * DAY_MS);
  const tvUrl = `${tvBase}?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`;

  const [ffResp, tvResp] = await Promise.all([
    fetchJsonWithTimeout(fetchImpl, ffUrl, {
      Accept: 'application/json',
      'User-Agent': 'MacroRadar-NQ-ES-GC/1.0',
    }),
    fetchJsonWithTimeout(fetchImpl, tvUrl, {
      Accept: 'application/json',
      Origin: 'https://www.tradingview.com',
      Referer: 'https://www.tradingview.com/',
      'User-Agent': 'MacroRadar-NQ-ES-GC/1.0',
    }),
  ]);

  const warnings: string[] = [];
  let ffEvents: readonly RawFeedEvent[] = [];
  let ffOk = false;

  if (ffResp.ok) {
    const parsed = parseForexFactoryPayload(ffResp.data);
    if (parsed.ok) {
      ffEvents = parsed.events;
      ffOk = true;
    } else {
      warnings.push(`ForexFactory parse failed: ${parsed.error}`);
    }
  } else {
    warnings.push(`ForexFactory fetch failed: ${ffResp.error}`);
  }

  let tvEvents: readonly RawFeedEvent[] = [];
  let tvOk = false;

  if (tvResp.ok) {
    const parsed = parseTradingViewPayload(tvResp.data);
    if (parsed.ok) {
      tvEvents = parsed.events;
      tvOk = true;
    } else {
      warnings.push(`TradingView parse failed: ${parsed.error}`);
    }
  } else {
    warnings.push(`TradingView fetch failed: ${tvResp.error}`);
  }

  if (!ffOk && !tvOk) {
    if (cached !== null) {
      return {
        events: cached.events,
        sources: {
          primary: cached.primary,
          secondary: cached.secondary,
          fetchedAtUtc: cached.fetchedAtUtc,
          warnings: [
            ...warnings,
            `Fallback to stale disk cache from ${cached.fetchedAtUtc}.`,
          ],
        },
        fromCache: true,
      };
    }
    throw new Error(`All calendar feeds failed (${warnings.join('; ')})`);
  }

  const primary: FeedSourceName = ffOk ? 'forexfactory' : 'tradingview';
  const secondary: FeedSourceName | null = ffOk && tvOk ? 'tradingview' : null;
  const events = mergeFeedEvents(ffEvents, tvEvents);
  const fetchedAtUtc = toUtcIsoString(options.nowMs);

  const cachePayload: FeedsCachePayload = {
    schemaVersion: 1,
    fetchedAtUtc,
    primary,
    secondary,
    warnings,
    events,
  };

  try {
    await writeJsonAtomic(cachePath, cachePayload);
  } catch (cacheWriteError: unknown) {
    const detail =
      cacheWriteError instanceof Error ? cacheWriteError.message : String(cacheWriteError);
    warnings.push(`Unable to write feed cache: ${detail}`);
  }

  return {
    events,
    sources: {
      primary,
      secondary,
      fetchedAtUtc,
      warnings,
    },
    fromCache: false,
  };
}

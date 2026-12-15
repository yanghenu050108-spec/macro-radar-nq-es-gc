export type BjtDate = string & { readonly __brand: 'BjtDate' };
export type BjtTime = string & { readonly __brand: 'BjtTime' };
export type UtcIsoString = string & { readonly __brand: 'UtcIsoString' };
export type AlertKey = string & { readonly __brand: 'AlertKey' };

export type StarRating = 1 | 2 | 3 | 4 | 5;
export type InstrumentTag = 'NQ' | 'ES' | 'GC';
export type CurrencyCode = 'USD' | 'EUR' | 'GBP' | 'JPY' | 'CNY' | 'CAD' | 'AUD' | 'NZD' | 'CHF';
export type FeedSourceName = 'forexfactory' | 'tradingview';
export type CboeSymbol = 'VIX' | 'VIX9D' | 'VXN' | 'GVZ';

export type DayRiskLevel =
  | 'calm'
  | 'elevated'
  | 'high'
  | 'extreme'
  | 'holiday_thin'
  | 'holiday_closed';

export type SessionNoticeKind =
  | 'full_close'
  | 'early_close'
  | 'bond_close_thin'
  | 'eu_holiday_thin'
  | 'xmas_newyear_thin'
  | 'pre_holiday_thin'
  | 'month_end_rebalance'
  | 'china_holiday_gc_thin'
  | 'quadruple_witching'
  | 'dst_shift';

export interface VolatilityMultiplier {
  readonly avg: number;
  readonly nq: number;
  readonly es: number;
  readonly gc: number;
}

export interface CboeIndexReading {
  readonly symbol: CboeSymbol;
  readonly close: number;
  readonly changePct: number | null;
  readonly percentile1y: number | null;
  readonly tradeDate: string;
}

export interface MarketVolatilitySnapshot {
  readonly asOfDate: string;
  readonly vix: CboeIndexReading | null;
  readonly vix9d: CboeIndexReading | null;
  readonly vxn: CboeIndexReading | null;
  readonly gvz: CboeIndexReading | null;
  readonly isTermStructureInverted: boolean;
  readonly inversionSpread: number | null;
  readonly summaryZh: string;
}

export interface SessionNoticeBase {
  readonly id: string;
  readonly dateBjt: BjtDate;
  readonly stars: StarRating;
  readonly titleZh: string;
  readonly shortBadgeZh: string;
  readonly nqEsScheduleZh: string;
  readonly gcScheduleZh: string;
  readonly liquidityNoteZh: string;
  readonly affectedInstruments: readonly InstrumentTag[];
}

export type SessionNotice =
  | (SessionNoticeBase & { readonly kind: 'full_close' })
  | (SessionNoticeBase & { readonly kind: 'early_close' })
  | (SessionNoticeBase & { readonly kind: 'bond_close_thin' })
  | (SessionNoticeBase & { readonly kind: 'eu_holiday_thin' })
  | (SessionNoticeBase & { readonly kind: 'xmas_newyear_thin' })
  | (SessionNoticeBase & { readonly kind: 'pre_holiday_thin' })
  | (SessionNoticeBase & { readonly kind: 'month_end_rebalance' })
  | (SessionNoticeBase & { readonly kind: 'china_holiday_gc_thin' })
  | (SessionNoticeBase & { readonly kind: 'quadruple_witching' })
  | (SessionNoticeBase & { readonly kind: 'dst_shift' });

export interface MacroEvent {
  readonly id: string;
  readonly utcIso: UtcIsoString;
  readonly utcMs: number;
  readonly dateBjt: BjtDate;
  readonly timeBjt: BjtTime;
  readonly currency: CurrencyCode;
  readonly rawTitle: string;
  readonly titleZh: string;
  readonly stars: StarRating;
  readonly instruments: readonly InstrumentTag[];
  readonly volatilityMult: VolatilityMultiplier | null;
  readonly traderTipZh: string | null;
  readonly forecast: string | null;
  readonly previous: string | null;
  readonly actual: string | null;
  readonly source: FeedSourceName;
}

export interface EventCluster {
  readonly id: string;
  readonly utcIso: UtcIsoString;
  readonly utcMs: number;
  readonly dateBjt: BjtDate;
  readonly timeBjt: BjtTime;
  readonly currency: CurrencyCode;
  readonly maxStars: StarRating;
  readonly maxMultAvg: number | null;
  readonly compactTitleZh: string;
  readonly instruments: readonly InstrumentTag[];
  readonly eventIds: readonly string[];
}

export interface DayBriefing {
  readonly dateBjt: BjtDate;
  readonly weekdayZh: string;
  readonly isWeekend: boolean;
  readonly riskLevel: DayRiskLevel;
  readonly riskBadgeZh: string;
  readonly maxStars: 0 | StarRating;
  readonly sessionStatusZh: string;
  readonly notices: readonly SessionNotice[];
  readonly clusters: readonly EventCluster[];
  readonly events: readonly MacroEvent[];
}

export interface SnapshotSourceMeta {
  readonly primary: FeedSourceName;
  readonly secondary: FeedSourceName | null;
  readonly fetchedAtUtc: UtcIsoString;
  readonly warnings: readonly string[];
}

export interface FeedSnapshot {
  readonly schemaVersion: 1;
  readonly generatedAtUtc: UtcIsoString;
  readonly generatedAtBjt: string;
  readonly timezone: 'Asia/Shanghai';
  readonly focusInstruments: readonly InstrumentTag[];
  readonly sources: SnapshotSourceMeta;
  readonly marketVolatility: MarketVolatilitySnapshot | null;
  readonly days: readonly DayBriefing[];
  readonly upcomingNotices: readonly SessionNotice[];
}

export interface RawFeedEvent {
  readonly utcMs: number;
  readonly currency: CurrencyCode;
  readonly title: string;
  readonly upstreamTier: 'low' | 'medium' | 'high';
  readonly forecast: string | null;
  readonly previous: string | null;
  readonly actual: string | null;
  readonly source: FeedSourceName;
}

export type PendingDispatch =
  | {
      readonly kind: 'morning_brief';
      readonly alertKey: AlertKey;
      readonly dateBjt: BjtDate;
      readonly briefing: DayBriefing;
      readonly upcomingNotices: readonly SessionNotice[];
      readonly marketVolatility: MarketVolatilitySnapshot | null;
    }
  | {
      readonly kind: 'pre_event_60m';
      readonly alertKey: AlertKey;
      readonly cluster: EventCluster;
      readonly events: readonly MacroEvent[];
      readonly minutesUntil: number;
      readonly dayNotices: readonly SessionNotice[];
    };

export interface DeliveryLedger {
  readonly version: 1;
  readonly sent: Readonly<Record<string, string>>;
}

export interface SchedulerConfig {
  readonly morningHourBjt: number;
  readonly morningWindowMinutes: number;
  readonly preAlertMinMinutes: number;
  readonly preAlertMaxMinutes: number;
  readonly minPreAlertStars: StarRating;
  readonly sendOnWeekends: boolean;
}

const BJT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BJT_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isBjtDate(value: string): value is BjtDate {
  return BJT_DATE_RE.test(value);
}

export function toBjtDate(value: string): BjtDate {
  if (!isBjtDate(value)) {
    throw new Error(`Invalid BjtDate: ${value}`);
  }
  return value;
}

export function isBjtTime(value: string): value is BjtTime {
  return BJT_TIME_RE.test(value);
}

export function toBjtTime(value: string): BjtTime {
  if (!isBjtTime(value)) {
    throw new Error(`Invalid BjtTime: ${value}`);
  }
  return value;
}

export function isUtcIsoString(value: string): value is UtcIsoString {
  return !Number.isNaN(Date.parse(value)) && value.endsWith('Z');
}

export function toUtcIsoString(ms: number): UtcIsoString {
  const iso = new Date(ms).toISOString();
  if (!isUtcIsoString(iso)) {
    throw new Error(`Invalid timestamp for UtcIsoString: ${String(ms)}`);
  }
  return iso;
}

export function isAlertKey(value: string): value is AlertKey {
  return /^(morning:\d{4}-\d{2}-\d{2}|pre60:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z:[A-Z]{3})$/.test(value);
}

export function toAlertKey(value: string): AlertKey {
  if (!isAlertKey(value)) {
    throw new Error(`Invalid AlertKey: ${value}`);
  }
  return value;
}

const CURRENCY_SET = new Set<string>(['USD', 'EUR', 'GBP', 'JPY', 'CNY', 'CAD', 'AUD', 'NZD', 'CHF']);

export function isCurrencyCode(value: string): value is CurrencyCode {
  return CURRENCY_SET.has(value);
}

export function assertNever(value: never): never {
  throw new Error(`Unhandled discriminated union member: ${JSON.stringify(value)}`);
}

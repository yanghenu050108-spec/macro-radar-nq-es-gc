import { clusterEvents } from './cluster.ts';
import { getSessionNoticesInRange } from './holidays.ts';
import { classifyRawEvent } from './instruments.ts';
import {
  addDaysBjt,
  formatBjtDate,
  formatBjtDateTime,
  formatBjtTime,
  getBjtWeekday,
} from './time.ts';
import {
  assertNever,
  toUtcIsoString,
  type BjtDate,
  type DayBriefing,
  type DayRiskLevel,
  type FeedSnapshot,
  type InstrumentTag,
  type MacroEvent,
  type MarketVolatilitySnapshot,
  type RawFeedEvent,
  type SessionNotice,
  type SnapshotSourceMeta,
  type StarRating,
} from './types.ts';

const FOCUS_INSTRUMENTS: readonly InstrumentTag[] = ['NQ', 'ES', 'GC'];

interface RiskSummary {
  readonly riskLevel: DayRiskLevel;
  readonly riskBadgeZh: string;
}

export interface BuildSnapshotParams {
  readonly nowMs: number;
  readonly rawEvents: readonly RawFeedEvent[];
  readonly sources: SnapshotSourceMeta;
  readonly marketVolatility?: MarketVolatilitySnapshot | null;
  readonly windowDays?: number;
  readonly upcomingNoticeDays?: number;
}

function slugifyId(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function compareMacroEvents(a: MacroEvent, b: MacroEvent): number {
  if (a.utcMs !== b.utcMs) {
    return a.utcMs - b.utcMs;
  }
  if (a.stars !== b.stars) {
    return b.stars - a.stars;
  }
  if (a.currency !== b.currency) {
    return a.currency < b.currency ? -1 : 1;
  }
  return a.titleZh < b.titleZh ? -1 : a.titleZh > b.titleZh ? 1 : 0;
}

export function buildMacroEvents(rawEvents: readonly RawFeedEvent[]): readonly MacroEvent[] {
  const deduped = new Map<string, MacroEvent>();

  for (const raw of rawEvents) {
    if (!Number.isFinite(raw.utcMs)) {
      continue;
    }

    const classification = classifyRawEvent(raw);
    if (classification === null || classification.stars < 3) {
      continue;
    }

    const utcIso = toUtcIsoString(raw.utcMs);
    const minuteBucket = Math.floor(raw.utcMs / 60_000);
    const dedupKey = `${String(minuteBucket)}|${raw.currency}|${classification.ruleId}|${classification.titleZh}`;

    const candidate: MacroEvent = {
      id: `${utcIso}:${raw.currency}:${slugifyId(classification.ruleId)}:${slugifyId(raw.title)}`,
      utcIso,
      utcMs: raw.utcMs,
      dateBjt: formatBjtDate(raw.utcMs),
      timeBjt: formatBjtTime(raw.utcMs),
      currency: raw.currency,
      rawTitle: raw.title.trim(),
      titleZh: classification.titleZh,
      stars: classification.stars,
      instruments: classification.instruments,
      volatilityMult: classification.volatilityMult,
      traderTipZh: classification.traderTipZh,
      forecast: raw.forecast,
      previous: raw.previous,
      actual: raw.actual,
      source: raw.source,
    };

    const existing = deduped.get(dedupKey);
    if (existing === undefined) {
      deduped.set(dedupKey, candidate);
      continue;
    }

    const preferCandidate =
      candidate.source === 'forexfactory' && existing.source !== 'forexfactory';
    const primary = preferCandidate ? candidate : existing;
    const secondary = preferCandidate ? existing : candidate;

    deduped.set(dedupKey, {
      ...primary,
      stars: primary.stars >= secondary.stars ? primary.stars : secondary.stars,
      volatilityMult: primary.volatilityMult ?? secondary.volatilityMult,
      traderTipZh: primary.traderTipZh ?? secondary.traderTipZh,
      forecast: primary.forecast ?? secondary.forecast,
      previous: primary.previous ?? secondary.previous,
      actual: primary.actual ?? secondary.actual,
    });
  }

  return [...deduped.values()].sort(compareMacroEvents);
}

function maxStarRating(
  events: readonly MacroEvent[],
  notices: readonly SessionNotice[],
): 0 | StarRating {
  let highest: 0 | StarRating = 0;
  for (const ev of events) {
    if (ev.stars > highest) {
      highest = ev.stars;
    }
  }
  for (const notice of notices) {
    if (notice.stars > highest) {
      highest = notice.stars;
    }
  }
  return highest;
}

function maxEventStars(events: readonly MacroEvent[]): 0 | StarRating {
  let highest: 0 | StarRating = 0;
  for (const ev of events) {
    if (ev.stars > highest) {
      highest = ev.stars;
    }
  }
  return highest;
}

type NoticeRiskBucket = 'closed' | 'early_close' | 'high' | 'thin' | 'informational';

function classifyNoticeRisk(notice: SessionNotice): NoticeRiskBucket {
  switch (notice.kind) {
    case 'full_close':
      return 'closed';
    case 'early_close':
      return 'early_close';
    case 'quadruple_witching':
    case 'dst_shift':
      return 'high';
    case 'bond_close_thin':
    case 'eu_holiday_thin':
    case 'xmas_newyear_thin':
    case 'pre_holiday_thin':
      return 'thin';
    case 'month_end_rebalance':
    case 'china_holiday_gc_thin':
      return 'informational';
    default:
      return assertNever(notice);
  }
}

function deriveDayRisk(
  events: readonly MacroEvent[],
  notices: readonly SessionNotice[],
): RiskSummary {
  let hasFullClose = false;
  let hasEarlyClose = false;
  let hasHighNotice = false;
  let thinNotice: SessionNotice | null = null;

  for (const notice of notices) {
    const bucket = classifyNoticeRisk(notice);
    switch (bucket) {
      case 'closed':
        hasFullClose = true;
        break;
      case 'early_close':
        hasEarlyClose = true;
        break;
      case 'high':
        hasHighNotice = true;
        break;
      case 'thin':
        if (thinNotice === null) {
          thinNotice = notice;
        }
        break;
      case 'informational':
        break;
      default:
        assertNever(bucket);
    }
  }

  if (hasFullClose) {
    return { riskLevel: 'holiday_closed', riskBadgeZh: '全天休市' };
  }

  const topEventStars = maxEventStars(events);
  if (topEventStars === 5) {
    return { riskLevel: 'extreme', riskBadgeZh: '核弹级 5★' };
  }

  if (hasEarlyClose) {
    return { riskLevel: 'holiday_thin', riskBadgeZh: '提前休市·低流动' };
  }

  if (topEventStars === 4 || hasHighNotice) {
    return { riskLevel: 'high', riskBadgeZh: '高波 4★' };
  }

  if (thinNotice !== null) {
    const riskBadgeZh =
      thinNotice.kind === 'xmas_newyear_thin'
        ? '跨年封盘·低流动'
        : thinNotice.kind === 'pre_holiday_thin'
          ? '节前尾盘偏薄'
          : '局部休市·偏薄';
    return { riskLevel: 'holiday_thin', riskBadgeZh };
  }

  if (topEventStars === 3) {
    return { riskLevel: 'elevated', riskBadgeZh: '关注 3★' };
  }

  return { riskLevel: 'calm', riskBadgeZh: '常规平静' };
}

function deriveSessionStatusZh(
  notices: readonly SessionNotice[],
  isWeekend: boolean,
): string {
  const lead = notices[0];
  if (lead !== undefined) {
    switch (lead.kind) {
      case 'full_close':
        return `${lead.titleZh}全天休市（${lead.nqEsScheduleZh}；${lead.gcScheduleZh}）`;
      case 'early_close':
        return `${lead.titleZh}提前休市（${lead.nqEsScheduleZh}；${lead.gcScheduleZh}）`;
      case 'bond_close_thin':
        return `${lead.titleZh}美债休市（美股与 CME 照常开盘，债市休市流动性下降）`;
      case 'eu_holiday_thin':
        return `${lead.titleZh}欧盘休市（15:00-20:00 BJT 欧盘流动性偏薄，美盘正常）`;
      case 'xmas_newyear_thin':
        return `${lead.titleZh}（欧美机构封盘结算，流动性偏薄，谨防横盘磨损与假突破）`;
      case 'pre_holiday_thin':
        return `${lead.titleZh}（美盘中后段流动性转差，注意提前落袋、避免重仓过节）`;
      case 'month_end_rebalance':
        return `${lead.titleZh}（11:00 ET 伦敦定盘与 15:50 ET 美股尾盘留意机构再平衡资金流）`;
      case 'china_holiday_gc_thin':
        return `${lead.titleZh}（亚盘黄金流动性偏薄，美盘与 NQ/ES 正常）`;
      case 'quadruple_witching':
        return `${lead.titleZh}（尾盘与开盘波动放大，注意换月）`;
      case 'dst_shift':
        return `${lead.titleZh}`;
      default:
        return assertNever(lead);
    }
  }

  if (isWeekend) {
    return '周末休市（北京时间周一早间 CME 恢复开盘）';
  }
  return '正常交易时段（美股与 CME/COMEX 常规开盘）';
}

export function buildFeedSnapshot(params: BuildSnapshotParams): FeedSnapshot {
  const windowDays = params.windowDays ?? 14;
  const upcomingNoticeDays = params.upcomingNoticeDays ?? 30;
  const startDateBjt = formatBjtDate(params.nowMs);
  const endWindowBjt = addDaysBjt(startDateBjt, Math.max(windowDays - 1, 0));
  const endNoticeBjt = addDaysBjt(startDateBjt, Math.max(upcomingNoticeDays, windowDays - 1));

  const macroEvents = buildMacroEvents(params.rawEvents);
  const upcomingNotices = getSessionNoticesInRange(startDateBjt, endNoticeBjt);

  const eventsByDate = new Map<BjtDate, MacroEvent[]>();
  for (const event of macroEvents) {
    if (event.dateBjt < startDateBjt || event.dateBjt > endWindowBjt) {
      continue;
    }
    const bucket = eventsByDate.get(event.dateBjt);
    if (bucket === undefined) {
      eventsByDate.set(event.dateBjt, [event]);
    } else {
      bucket.push(event);
    }
  }

  const noticesByDate = new Map<BjtDate, SessionNotice[]>();
  for (const notice of upcomingNotices) {
    if (notice.dateBjt < startDateBjt || notice.dateBjt > endWindowBjt) {
      continue;
    }
    const bucket = noticesByDate.get(notice.dateBjt);
    if (bucket === undefined) {
      noticesByDate.set(notice.dateBjt, [notice]);
    } else {
      bucket.push(notice);
    }
  }

  const days: DayBriefing[] = [];
  for (let offset = 0; offset < windowDays; offset += 1) {
    const dateBjt = addDaysBjt(startDateBjt, offset);
    const weekday = getBjtWeekday(dateBjt);
    const dayEvents = eventsByDate.get(dateBjt) ?? [];
    const dayNotices = noticesByDate.get(dateBjt) ?? [];
    const dayClusters = clusterEvents(dayEvents);
    const { riskLevel, riskBadgeZh } = deriveDayRisk(dayEvents, dayNotices);

    days.push({
      dateBjt,
      weekdayZh: weekday.zh,
      isWeekend: weekday.isWeekend,
      riskLevel,
      riskBadgeZh,
      maxStars: maxStarRating(dayEvents, dayNotices),
      sessionStatusZh: deriveSessionStatusZh(dayNotices, weekday.isWeekend),
      notices: dayNotices,
      clusters: dayClusters,
      events: dayEvents,
    });
  }

  return {
    schemaVersion: 1,
    generatedAtUtc: toUtcIsoString(params.nowMs),
    generatedAtBjt: formatBjtDateTime(params.nowMs),
    timezone: 'Asia/Shanghai',
    focusInstruments: FOCUS_INSTRUMENTS,
    sources: params.sources,
    marketVolatility: params.marketVolatility ?? null,
    days,
    upcomingNotices,
  };
}

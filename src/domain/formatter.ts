import { addDaysBjt, formatNyTime, getBjtWeekday } from './time.ts';
import type {
  CboeIndexReading,
  DayBriefing,
  MacroEvent,
  MarketVolatilitySnapshot,
  PendingDispatch,
  SessionNotice,
  StarRating,
  VolatilityMultiplier,
} from './types.ts';

export type PreEventDispatch = Extract<PendingDispatch, { readonly kind: 'pre_event_60m' }>;

const STAR_RISK_HINTS: Readonly<Record<StarRating, string>> = {
  5: '5★ 核弹级数据：警惕点差扩大与双边扫损，提前检查挂单与仓位。',
  4: '4★ 高波动催化：留意发布瞬间流动性抽离与扫盘。',
  3: '3★ 常规催化：关注预期差及美债收益率瞬时反应。',
  2: '2★ 关注数据公布后的短线情绪变化。',
  1: '1★ 轻量数据，留意盘面结构即可。',
};

export function formatStars(stars: StarRating): string {
  return `${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}`;
}

function formatExpectations(forecast: string | null, previous: string | null): string | null {
  if (forecast === null && previous === null) {
    return null;
  }
  return `预期：${forecast ?? '—'} | 前值：${previous ?? '—'}`;
}

function formatCompactMult(mult: VolatilityMultiplier | null): string {
  if (mult === null) {
    return '';
  }
  return ` | 实测 ${mult.avg.toFixed(1)}× (NQ ${mult.nq.toFixed(1)}×/ES ${mult.es.toFixed(1)}×/GC ${mult.gc.toFixed(1)}×)`;
}

function selectClusterMult(events: readonly MacroEvent[]): VolatilityMultiplier | null {
  let best: VolatilityMultiplier | null = null;
  for (const ev of events) {
    if (ev.volatilityMult !== null) {
      if (best === null || ev.volatilityMult.avg > best.avg) {
        best = ev.volatilityMult;
      }
    }
  }
  return best;
}

function hasFomcRateDecision(events: readonly MacroEvent[]): boolean {
  return events.some(
    (ev) =>
      ev.stars === 5 &&
      ev.currency === 'USD' &&
      (ev.titleZh === '美联储利率决议' || ev.titleZh === '美联储货币政策声明'),
  );
}

function formatNoticeHeading(notice: SessionNotice): string {
  if (notice.titleZh.includes(notice.shortBadgeZh)) {
    return notice.titleZh;
  }
  return `${notice.titleZh}（${notice.shortBadgeZh}）`;
}

function formatUpcomingSummaryLine(notice: SessionNotice): string {
  const weekdayZh = getBjtWeekday(notice.dateBjt).zh;
  const heading = formatNoticeHeading(notice);
  if (notice.kind === 'full_close' || notice.kind === 'early_close') {
    return `- ${notice.dateBjt} ${weekdayZh}：${heading}\n  NQ/ES：${notice.nqEsScheduleZh}\n  GC：${notice.gcScheduleZh}`;
  }
  return `- ${notice.dateBjt} ${weekdayZh}：${heading}`;
}

function formatCboeReadingPart(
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

function formatMarketVolatilityBlock(vol: MarketVolatilitySnapshot): readonly string[] {
  const lines: string[] = ['■ 市场恐慌温度计（CBOE 昨日收盘）'];
  const parts = [
    formatCboeReadingPart('标普 VIX', vol.vix, true),
    formatCboeReadingPart('纳指 VXN', vol.vxn, false),
    formatCboeReadingPart('黄金 GVZ', vol.gvz, false),
  ].filter((part): part is string => part !== null);

  if (parts.length > 0) {
    lines.push(`${parts.join(' | ')}（截至 ${vol.asOfDate}）`);
  } else if (vol.vix9d !== null) {
    const vix9dPart = formatCboeReadingPart('超短 VIX9D', vol.vix9d, true);
    if (vix9dPart !== null) {
      lines.push(`${vix9dPart}（截至 ${vol.asOfDate}）`);
    }
  }

  if (
    vol.isTermStructureInverted &&
    vol.vix9d !== null &&
    vol.vix !== null &&
    vol.inversionSpread !== null
  ) {
    lines.push(
      `⚠ 期限结构倒挂：VIX9D ${vol.vix9d.close.toFixed(2)} > VIX ${vol.vix.close.toFixed(2)}（+${vol.inversionSpread.toFixed(2)}），期权市场正在押注近期极端波动！`,
    );
  }

  return lines;
}

export function formatMorningBriefText(
  briefing: DayBriefing,
  upcomingNotices: readonly SessionNotice[],
  marketVolatility: MarketVolatilitySnapshot | null = null,
): string {
  const lines: string[] = [
    `【NQ/ES/GC 交易日晨报 ${briefing.dateBjt} ${briefing.weekdayZh}】 [${briefing.riskBadgeZh}]`,
    '',
    '■ 停盘与流动性状态',
    `状态：${briefing.sessionStatusZh}`,
  ];

  for (const notice of briefing.notices) {
    lines.push(`- ${formatNoticeHeading(notice)}`);
    lines.push(`  NQ/ES：${notice.nqEsScheduleZh}`);
    lines.push(`  GC：${notice.gcScheduleZh}`);
    lines.push(`  提示：${notice.liquidityNoteZh}`);
  }

  lines.push('');
  lines.push('■ 今日重点消息面（北京时间 UTC+8，3★及以上）');

  if (briefing.events.length === 0) {
    lines.push('今日无 3★ 及以上重点宏观数据。');
  } else {
    for (const event of briefing.events) {
      const nyTime = formatNyTime(event.utcMs);
      const tags = `[${event.instruments.join('/')}]`;
      const multSuffix = formatCompactMult(event.volatilityMult);
      lines.push(
        `${event.timeBjt}（纽约 ${nyTime}） ${formatStars(event.stars)} ${event.titleZh} ${tags}${multSuffix}`,
      );
      const expectations = formatExpectations(event.forecast, event.previous);
      if (expectations !== null) {
        lines.push(`  ${expectations}`);
      }
    }
  }

  if (hasFomcRateDecision(briefing.events)) {
    lines.push('');
    lines.push(
      '※ Pre-FOMC 会前偏静提醒：美联储议息日美东 14:00 决议公布前市场通常观望缩量、走势磨人，切忌在决议前耗尽仓位与耐心。',
    );
  }

  const horizonEnd = addDaysBjt(briefing.dateBjt, 7);
  const seenMultiDayKinds = new Set<string>(
    briefing.notices
      .filter((n) => n.kind === 'xmas_newyear_thin' || n.kind === 'china_holiday_gc_thin')
      .map((n) => n.kind),
  );
  const nextSevenDaysNotices = upcomingNotices.filter((notice) => {
    if (notice.dateBjt <= briefing.dateBjt || notice.dateBjt > horizonEnd) {
      return false;
    }
    if (notice.kind === 'xmas_newyear_thin' || notice.kind === 'china_holiday_gc_thin') {
      if (seenMultiDayKinds.has(notice.kind)) {
        return false;
      }
      seenMultiDayKinds.add(notice.kind);
    }
    return true;
  });

  if (nextSevenDaysNotices.length > 0) {
    lines.push('');
    lines.push('■ 未来 7 天停盘/异动预告');
    for (const notice of nextSevenDaysNotices) {
      lines.push(formatUpcomingSummaryLine(notice));
    }
  }

  if (marketVolatility !== null) {
    lines.push('');
    lines.push(...formatMarketVolatilityBlock(marketVolatility));
  }

  return lines.join('\n');
}

export function formatPreEventAlertText(dispatch: PreEventDispatch): string {
  const { cluster, events, minutesUntil, dayNotices } = dispatch;
  const tags = `[${cluster.instruments.join('/')}]`;
  const nyTime = formatNyTime(cluster.utcMs);
  const clusterMult = selectClusterMult(events);
  const traderTip = events.find((ev) => ev.traderTipZh !== null)?.traderTipZh ?? null;

  const lines: string[] = [
    `【距发布约 ${String(minutesUntil)} 分钟】 北京时间 ${cluster.timeBjt}（纽约 ${nyTime}） 重点数据预警`,
    `${formatStars(cluster.maxStars)} ${cluster.compactTitleZh} ${tags}`,
  ];

  if (clusterMult !== null) {
    lines.push(
      `历史 1h 波幅约平时 ${clusterMult.avg.toFixed(1)}×：NQ ${clusterMult.nq.toFixed(1)}× / ES ${clusterMult.es.toFixed(1)}× / GC ${clusterMult.gc.toFixed(1)}×`,
    );
  }

  lines.push('');

  for (const event of events) {
    const expectations = formatExpectations(event.forecast, event.previous);
    if (expectations !== null) {
      lines.push(`- ${event.titleZh}（${expectations}）`);
    } else {
      lines.push(`- ${event.titleZh}`);
    }
  }

  if (dayNotices.length > 0) {
    const noticeSummary = dayNotices.map((n) => `${n.titleZh}`).join('；');
    lines.push('');
    lines.push(`当日盘面提示：${noticeSummary}`);
  }

  lines.push('');
  if (traderTip !== null) {
    lines.push(`交易要点：${traderTip}`);
  }
  lines.push(`风控提示：${STAR_RISK_HINTS[cluster.maxStars]}`);

  return lines.join('\n');
}

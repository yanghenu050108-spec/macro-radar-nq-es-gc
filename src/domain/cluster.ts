import type {
  CurrencyCode,
  EventCluster,
  InstrumentTag,
  MacroEvent,
  StarRating,
} from './types.ts';

interface ClusterLabelRule {
  readonly currency: CurrencyCode;
  readonly match: (events: readonly MacroEvent[]) => string | null;
}

function hasTitle(events: readonly MacroEvent[], pattern: RegExp): boolean {
  return events.some((ev) => pattern.test(ev.titleZh));
}

function countMatching(events: readonly MacroEvent[], pattern: RegExp): number {
  let count = 0;
  for (const ev of events) {
    if (pattern.test(ev.titleZh)) {
      count += 1;
    }
  }
  return count;
}

function withRemainder(base: string, total: number, covered: number): string {
  return total > covered ? `${base} 等${String(total)}项` : base;
}

const CLUSTER_LABEL_RULES: readonly ClusterLabelRule[] = [
  {
    currency: 'USD',
    match: (events) => {
      if (hasTitle(events, /^美联储利率决议$/)) {
        return '美联储利率决议';
      }
      if (hasTitle(events, /^美国核心CPI/) && hasTitle(events, /^美国CPI/)) {
        return withRemainder('美国CPI/核心CPI', events.length, countMatching(events, /^美国(?:核心)?CPI/));
      }
      if (hasTitle(events, /^美国非农就业人口$/) && hasTitle(events, /^美国失业率$/)) {
        const payrollCount = countMatching(events, /^美国(?:非农就业人口|失业率|平均每小时工资)/);
        return withRemainder('美国非农/失业率', events.length, payrollCount);
      }
      if (hasTitle(events, /^美国核心PCE物价指数/) && hasTitle(events, /^美国PCE物价指数/)) {
        const pceCount = countMatching(events, /^美国(?:核心)?PCE物价指数/);
        return withRemainder('美国PCE/核心PCE', events.length, pceCount);
      }
      if (hasTitle(events, /^美国核心零售销售/) && hasTitle(events, /^美国零售销售/)) {
        const retailCount = countMatching(events, /^美国(?:核心)?零售销售/);
        return withRemainder('美国零售/核心零售', events.length, retailCount);
      }
      if (hasTitle(events, /^美国核心PPI/) && hasTitle(events, /^美国PPI/)) {
        const ppiCount = countMatching(events, /^美国(?:核心)?PPI/);
        return withRemainder('美国PPI/核心PPI', events.length, ppiCount);
      }
      if (hasTitle(events, /^美国核心耐用品订单/) && hasTitle(events, /^美国耐用品订单/)) {
        const durableCount = countMatching(events, /^美国(?:核心)?耐用品订单/);
        return withRemainder('美国耐用品/核心耐用品订单', events.length, durableCount);
      }
      if (
        hasTitle(events, /^美国标普全球制造业PMI初值$/) &&
        hasTitle(events, /^美国标普全球服务业PMI初值$/)
      ) {
        const pmiCount = countMatching(events, /^美国标普全球(?:制造业|服务业)PMI初值$/);
        return withRemainder('美国标普全球制造业/服务业PMI初值', events.length, pmiCount);
      }
      if (
        hasTitle(events, /^美国密歇根大学消费者信心指数/) &&
        hasTitle(events, /^美国密歇根大学通胀预期/)
      ) {
        const uomCount = countMatching(events, /^美国密歇根大学/);
        return withRemainder('美国密歇根消费者信心/通胀预期', events.length, uomCount);
      }
      return null;
    },
  },
  {
    currency: 'GBP',
    match: (events) => (hasTitle(events, /^英国央行利率决议$/) ? '英国央行利率决议' : null),
  },
  {
    currency: 'EUR',
    match: (events) => (hasTitle(events, /^欧洲央行利率决议$/) ? '欧洲央行利率决议' : null),
  },
  {
    currency: 'JPY',
    match: (events) => (hasTitle(events, /^日本央行利率决议$/) ? '日本央行利率决议' : null),
  },
];

function computeCompactTitle(
  currency: CurrencyCode,
  sortedMembers: readonly MacroEvent[],
  leadEvent: MacroEvent,
): string {
  if (sortedMembers.length === 1) {
    return leadEvent.titleZh;
  }

  for (const rule of CLUSTER_LABEL_RULES) {
    if (rule.currency !== currency) {
      continue;
    }
    const matched = rule.match(sortedMembers);
    if (matched !== null) {
      return matched;
    }
  }

  return `${leadEvent.titleZh} 等${String(sortedMembers.length)}项`;
}

function mergeInstruments(members: readonly MacroEvent[]): readonly InstrumentTag[] {
  const seen = new Set<InstrumentTag>();
  const ordered: InstrumentTag[] = [];
  for (const member of members) {
    for (const tag of member.instruments) {
      if (!seen.has(tag)) {
        seen.add(tag);
        ordered.push(tag);
      }
    }
  }
  return ordered;
}

function compareClusterMembers(a: MacroEvent, b: MacroEvent): number {
  if (a.stars !== b.stars) {
    return b.stars - a.stars;
  }
  if (a.titleZh !== b.titleZh) {
    return a.titleZh < b.titleZh ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function clusterEvents(events: readonly MacroEvent[]): readonly EventCluster[] {
  const grouped = new Map<string, MacroEvent[]>();

  for (const event of events) {
    const key = `${event.utcIso}|${event.currency}`;
    const bucket = grouped.get(key);
    if (bucket === undefined) {
      grouped.set(key, [event]);
    } else {
      bucket.push(event);
    }
  }

  const clusters: EventCluster[] = [];

  for (const members of grouped.values()) {
    const sorted = [...members].sort(compareClusterMembers);
    const lead = sorted[0];
    if (lead === undefined) {
      continue;
    }

    let maxStars: StarRating = lead.stars;
    let maxMultAvg: number | null = null;
    for (const member of sorted) {
      if (member.stars > maxStars) {
        maxStars = member.stars;
      }
      if (member.volatilityMult !== null) {
        if (maxMultAvg === null || member.volatilityMult.avg > maxMultAvg) {
          maxMultAvg = member.volatilityMult.avg;
        }
      }
    }

    clusters.push({
      id: `cluster:${lead.utcIso}:${lead.currency}`,
      utcIso: lead.utcIso,
      utcMs: lead.utcMs,
      dateBjt: lead.dateBjt,
      timeBjt: lead.timeBjt,
      currency: lead.currency,
      maxStars,
      maxMultAvg,
      compactTitleZh: computeCompactTitle(lead.currency, sorted, lead),
      instruments: mergeInstruments(sorted),
      eventIds: sorted.map((item) => item.id),
    });
  }

  clusters.sort((a, b) => {
    if (a.utcMs !== b.utcMs) {
      return a.utcMs - b.utcMs;
    }
    if (a.maxStars !== b.maxStars) {
      return b.maxStars - a.maxStars;
    }
    return a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0;
  });

  return clusters;
}

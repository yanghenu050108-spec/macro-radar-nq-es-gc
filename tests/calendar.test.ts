import assert from 'node:assert/strict';
import test from 'node:test';
import { clusterEvents } from '../src/domain/cluster.ts';
import {
  getSessionNoticesForYear,
  getSessionNoticesInRange,
} from '../src/domain/holidays.ts';
import { classifyRawEvent } from '../src/domain/instruments.ts';
import { buildFeedSnapshot, buildMacroEvents } from '../src/domain/snapshot.ts';
import {
  addDaysBjt,
  bjtDateTimeToUtcMs,
  ctLocalToUtcMs,
  formatBjtDate,
  formatBjtTime,
  formatNyTime,
  nyLocalToUtcMs,
} from '../src/domain/time.ts';
import {
  toBjtDate,
  toUtcIsoString,
  type CurrencyCode,
  type RawFeedEvent,
  type StarRating,
  type VolatilityMultiplier,
} from '../src/domain/types.ts';

function makeRaw(params: {
  readonly title: string;
  readonly currency?: CurrencyCode;
  readonly upstreamTier?: RawFeedEvent['upstreamTier'];
  readonly utcIso?: string;
  readonly forecast?: string | null;
  readonly previous?: string | null;
  readonly source?: RawFeedEvent['source'];
}): RawFeedEvent {
  return {
    utcMs: Date.parse(params.utcIso ?? '2026-12-15T13:30:00Z'),
    currency: params.currency ?? 'USD',
    title: params.title,
    upstreamTier: params.upstreamTier ?? 'high',
    forecast: params.forecast ?? '0.2%',
    previous: params.previous ?? '0.3%',
    actual: null,
    source: params.source ?? 'forexfactory',
  };
}

test('NQ/ES/GC star classification matches empirical calibration, multipliers, and noise filtering', () => {
  const cases: readonly {
    readonly raw: RawFeedEvent;
    readonly stars: StarRating | null;
    readonly titleZh?: string;
    readonly instruments?: readonly ('NQ' | 'ES' | 'GC')[];
    readonly mult?: VolatilityMultiplier | null;
  }[] = [
    // 5-star catalysts
    {
      raw: makeRaw({ title: 'Federal Funds Rate' }),
      stars: 5,
      titleZh: '美联储利率决议',
      instruments: ['NQ', 'ES', 'GC'],
      mult: { avg: 3.5, nq: 2.6, es: 2.7, gc: 5.2 },
    },
    {
      raw: makeRaw({ title: 'FOMC Press Conference' }),
      stars: 5,
      titleZh: '美联储新闻发布会',
      mult: { avg: 3.5, nq: 2.6, es: 2.7, gc: 5.2 },
    },
    {
      raw: makeRaw({ title: 'Non-Farm Employment Change' }),
      stars: 5,
      titleZh: '美国非农就业人口',
      mult: { avg: 2.3, nq: 2.2, es: 2.3, gc: 2.2 },
    },
    {
      raw: makeRaw({ title: 'CPI y/y' }),
      stars: 5,
      titleZh: '美国CPI年率',
      instruments: ['NQ', 'ES', 'GC'],
      mult: { avg: 2.0, nq: 2.3, es: 2.1, gc: 1.8 },
    },
    {
      raw: makeRaw({ title: 'Core CPI m/m' }),
      stars: 5,
      titleZh: '美国核心CPI月率',
      mult: { avg: 2.0, nq: 2.3, es: 2.1, gc: 1.8 },
    },

    // 4-star catalysts
    {
      raw: makeRaw({ title: 'FOMC Meeting Minutes' }),
      stars: 4,
      titleZh: '美联储货币政策会议纪要',
      mult: { avg: 1.5, nq: 1.3, es: 1.5, gc: 1.7 },
    },
    {
      raw: makeRaw({ title: 'ISM Manufacturing PMI' }),
      stars: 4,
      titleZh: '美国ISM制造业PMI',
      mult: null,
    },
    {
      raw: makeRaw({ title: 'ISM Services PMI' }),
      stars: 4,
      titleZh: '美国ISM非制造业PMI',
      mult: null,
    },
    {
      raw: makeRaw({ title: 'Unemployment Rate' }),
      stars: 4,
      titleZh: '美国失业率',
      mult: { avg: 2.3, nq: 2.2, es: 2.3, gc: 2.2 },
    },
    {
      raw: makeRaw({ title: 'Average Hourly Earnings m/m' }),
      stars: 4,
      titleZh: '美国平均每小时工资月率',
      mult: { avg: 2.3, nq: 2.2, es: 2.3, gc: 2.2 },
    },
    {
      raw: makeRaw({ title: 'Fed Chair Powell Speaks' }),
      stars: 4,
      titleZh: '美联储主席鲍威尔讲话',
      mult: null,
    },
    {
      raw: makeRaw({ title: '10-y Bond Auction', upstreamTier: 'medium' }),
      stars: 4,
      titleZh: '美国10年期国债拍卖',
      mult: null,
    },
    {
      raw: makeRaw({ title: '30-Year Bond Auction', upstreamTier: 'medium' }),
      stars: 4,
      titleZh: '美国30年期国债拍卖',
      mult: null,
    },

    // 3-star catalysts (empirically calibrated PPI, Core PCE, GDP, Retail Sales, ECB, BoJ, ADP, Flash PMI)
    {
      raw: makeRaw({ title: 'Main Refinancing Rate', currency: 'EUR' }),
      stars: 3,
      titleZh: '欧洲央行利率决议',
      instruments: ['NQ', 'ES', 'GC'],
      mult: { avg: 1.3, nq: 1.3, es: 1.5, gc: 1.1 },
    },
    {
      raw: makeRaw({ title: 'ECB Press Conference', currency: 'EUR' }),
      stars: 3,
      titleZh: '欧洲央行新闻发布会',
      instruments: ['NQ', 'ES', 'GC'],
      mult: { avg: 1.3, nq: 1.4, es: 1.4, gc: 1.2 },
    },
    {
      raw: makeRaw({ title: 'BOJ Policy Rate', currency: 'JPY' }),
      stars: 3,
      titleZh: '日本央行利率决议',
      instruments: ['NQ', 'ES', 'GC'],
      mult: { avg: 1.3, nq: 1.5, es: 1.3, gc: 1.2 },
    },
    // Empirically demoted BoE (1.06x) & BoJ Press Conf (1.00x)
    {
      raw: makeRaw({ title: 'Official Bank Rate', currency: 'GBP' }),
      stars: 2,
      titleZh: '英国央行利率决议',
      instruments: ['GC', 'NQ', 'ES'],
      mult: { avg: 1.1, nq: 1.0, es: 1.0, gc: 1.2 },
    },
    {
      raw: makeRaw({ title: 'BOJ Press Conference', currency: 'JPY' }),
      stars: 1,
      titleZh: '日本央行新闻发布会',
      instruments: ['NQ', 'ES', 'GC'],
      mult: { avg: 1.0, nq: 1.0, es: 1.1, gc: 0.9 },
    },
    {
      raw: makeRaw({ title: 'Core PPI m/m', upstreamTier: 'high' }),
      stars: 3,
      titleZh: '美国核心PPI月率',
      mult: { avg: 1.3, nq: 1.4, es: 1.3, gc: 1.2 },
    },
    {
      raw: makeRaw({ title: 'PPI m/m', upstreamTier: 'high' }),
      stars: 3,
      titleZh: '美国PPI月率',
      mult: { avg: 1.3, nq: 1.4, es: 1.3, gc: 1.2 },
    },
    {
      raw: makeRaw({ title: 'Core PCE Price Index m/m' }),
      stars: 3,
      titleZh: '美国核心PCE物价指数月率',
      mult: { avg: 1.3, nq: 1.3, es: 1.3, gc: 1.2 },
    },
    {
      raw: makeRaw({ title: 'PCE Price Index m/m', upstreamTier: 'medium' }),
      stars: 3,
      titleZh: '美国PCE物价指数月率',
      mult: { avg: 1.3, nq: 1.3, es: 1.3, gc: 1.2 },
    },
    {
      raw: makeRaw({ title: 'Advance GDP q/q' }),
      stars: 3,
      titleZh: '美国GDP初值季率',
      mult: { avg: 1.2, nq: 1.3, es: 1.2, gc: 1.3 },
    },
    {
      raw: makeRaw({ title: 'Retail Sales m/m' }),
      stars: 3,
      titleZh: '美国零售销售月率',
      mult: { avg: 1.2, nq: 1.3, es: 1.2, gc: 1.3 },
    },
    {
      raw: makeRaw({ title: 'Core Retail Sales m/m' }),
      stars: 3,
      titleZh: '美国核心零售销售月率',
      mult: { avg: 1.2, nq: 1.3, es: 1.2, gc: 1.3 },
    },
    {
      raw: makeRaw({ title: 'Retail Sales Control Group', source: 'tradingview' }),
      stars: 3,
      titleZh: '美国零售销售控制组月率',
      mult: { avg: 1.2, nq: 1.3, es: 1.2, gc: 1.3 },
    },
    {
      raw: makeRaw({ title: 'ADP Non-Farm Employment Change' }),
      stars: 3,
      titleZh: '美国ADP就业人数',
      mult: null,
    },
    {
      raw: makeRaw({ title: 'Flash Manufacturing PMI', upstreamTier: 'low' }),
      stars: 3,
      titleZh: '美国标普全球制造业PMI初值',
      mult: null,
    },

    // 2★ / 1★ empirically demoted (filtered out of 3★+ schedule & T-60min alerts)
    {
      raw: makeRaw({ title: 'Unemployment Claims', upstreamTier: 'medium' }),
      stars: 2,
      titleZh: '美国初请失业金人数',
      mult: { avg: 1.2, nq: 1.1, es: 1.2, gc: 1.2 },
    },
    {
      raw: makeRaw({ title: 'CB Consumer Confidence' }),
      stars: 2,
      titleZh: '美国谘商会消费者信心指数',
      mult: null,
    },
    {
      raw: makeRaw({ title: 'UoM Consumer Sentiment' }),
      stars: 1,
      titleZh: '美国密歇根大学消费者信心指数',
      mult: { avg: 1.1, nq: 1.1, es: 1.1, gc: 1.2 },
    },
    {
      raw: makeRaw({ title: 'JOLTS Job Openings' }),
      stars: 1,
      titleZh: '美国JOLTs职位空缺',
      mult: { avg: 1.1, nq: 1.1, es: 1.0, gc: 1.2 },
    },
    {
      raw: makeRaw({ title: 'Durable Goods Orders m/m' }),
      stars: 1,
      titleZh: '美国耐用品订单月率',
      mult: { avg: 1.0, nq: 1.0, es: 1.0, gc: 1.0 },
    },
    {
      raw: makeRaw({ title: 'Core Durable Goods Orders m/m' }),
      stars: 1,
      titleZh: '美国核心耐用品订单月率',
      mult: { avg: 1.0, nq: 1.0, es: 1.0, gc: 1.0 },
    },
    {
      raw: makeRaw({ title: 'Housing Starts', upstreamTier: 'medium' }),
      stars: 1,
      titleZh: '美国新屋开工',
      mult: null,
    },

    // Filtered out noise
    {
      raw: makeRaw({ title: 'BusinessNZ Services Index', currency: 'NZD', upstreamTier: 'low' }),
      stars: null,
    },
    {
      raw: makeRaw({ title: 'GDP q/q', currency: 'NZD', upstreamTier: 'high' }),
      stars: null,
    },
    {
      raw: makeRaw({ title: 'CPI m/m', currency: 'CAD', upstreamTier: 'high' }),
      stars: null,
    },
    {
      raw: makeRaw({ title: 'ADP Weekly Employment Change', currency: 'USD', upstreamTier: 'low' }),
      stars: null,
    },
    {
      raw: makeRaw({ title: 'Unemployment Claims', currency: 'USD', upstreamTier: 'low' }),
      stars: null,
    },
    {
      raw: makeRaw({ title: 'Housing Starts', currency: 'USD', upstreamTier: 'low' }),
      stars: null,
    },
    {
      raw: makeRaw({
        title: 'PPI Machinery Manufacturing',
        currency: 'USD',
        upstreamTier: 'medium',
        source: 'tradingview',
      }),
      stars: null,
    },
    {
      raw: makeRaw({ title: 'FOMC Member Bowman Speaks', currency: 'USD', upstreamTier: 'low' }),
      stars: null,
    },
  ];

  for (const item of cases) {
    const actual = classifyRawEvent(item.raw);
    if (item.stars === null) {
      assert.equal(actual, null, `Expected "${item.raw.currency} ${item.raw.title}" to be filtered out`);
      continue;
    }
    assert.ok(actual !== null, `Expected "${item.raw.currency} ${item.raw.title}" to match`);
    assert.equal(actual.stars, item.stars, `Star mismatch for "${item.raw.title}"`);
    if (item.titleZh !== undefined) {
      assert.equal(actual.titleZh, item.titleZh, `Chinese title mismatch for "${item.raw.title}"`);
    }
    if (item.instruments !== undefined) {
      assert.deepEqual(actual.instruments, item.instruments);
    }
    if (item.mult !== undefined) {
      assert.deepEqual(actual.volatilityMult, item.mult, `Mult mismatch for "${item.raw.title}"`);
    }
    assert.ok(actual.traderTipZh !== null && actual.traderTipZh.length > 0);
    assert.doesNotMatch(actual.traderTipZh, /RangeCast|当天的卡/);
  }

  // buildMacroEvents filters strictly to 3★+ so 2★ Claims and 1★ Durable/JOLTS/UoM never enter core events
  const coreEvents = buildMacroEvents([
    makeRaw({ title: 'Core PCE Price Index m/m', utcIso: '2026-12-15T13:30:00Z' }),
    makeRaw({ title: 'Unemployment Claims', upstreamTier: 'medium', utcIso: '2026-12-17T13:30:00Z' }),
    makeRaw({ title: 'Durable Goods Orders m/m', utcIso: '2026-12-18T13:30:00Z' }),
    makeRaw({ title: 'JOLTS Job Openings', utcIso: '2026-12-18T15:00:00Z' }),
    makeRaw({ title: 'UoM Consumer Sentiment', utcIso: '2026-12-18T15:00:00Z' }),
  ]);
  assert.equal(coreEvents.length, 1);
  assert.equal(coreEvents[0]?.titleZh, '美国核心PCE物价指数月率');
  assert.deepEqual(coreEvents[0]?.volatilityMult, { avg: 1.3, nq: 1.3, es: 1.3, gc: 1.2 });
});

test('2026 US/CME holidays, early closes, DST, Quadruple Witching, and new liquidity notices compute exact dates & hours', () => {
  const notices2026 = getSessionNoticesForYear(2026);
  const byDateAndKind = (date: string, kind: string) =>
    notices2026.find((n) => n.dateBjt === date && n.kind === kind);

  // Full close: New Year's Day, Good Friday (2026-04-03), Christmas Day (2026-12-25)
  const goodFriday = byDateAndKind('2026-04-03', 'full_close');
  assert.ok(goodFriday !== undefined);
  assert.equal(goodFriday.stars, 5);

  const christmas = byDateAndKind('2026-12-25', 'full_close');
  assert.ok(christmas !== undefined);
  assert.equal(christmas.stars, 5);

  // Winter DST CME holiday early halt: MLK Day 2026-01-19 (CST UTC-6 -> 12:00 CT = 次日 02:00 BJT, 13:30 CT = 次日 03:30 BJT)
  const mlkDay = byDateAndKind('2026-01-19', 'early_close');
  assert.ok(mlkDay !== undefined);
  assert.equal(mlkDay.stars, 4);
  assert.match(mlkDay.nqEsScheduleZh, /次日 02:00 BJT/);
  assert.match(mlkDay.gcScheduleZh, /次日 03:30 BJT/);

  // Summer DST CME holiday early halt: Memorial Day 2026-05-25 (CDT UTC-5 -> 12:00 CT = 次日 01:00 BJT, 13:30 CT = 次日 02:30 BJT)
  const memorialDay = byDateAndKind('2026-05-25', 'early_close');
  assert.ok(memorialDay !== undefined);
  assert.equal(memorialDay.stars, 4);
  assert.match(memorialDay.nqEsScheduleZh, /次日 01:00 BJT/);
  assert.match(memorialDay.gcScheduleZh, /次日 02:30 BJT/);

  // Thanksgiving 2026-11-26 (winter CST -> 02:00 / 03:30 BJT) & Black Friday 2026-11-27 (half day -> 02:15 / 02:45 BJT)
  const thanksgiving = byDateAndKind('2026-11-26', 'early_close');
  assert.ok(thanksgiving !== undefined);
  assert.match(thanksgiving.nqEsScheduleZh, /次日 02:00 BJT/);
  assert.match(thanksgiving.gcScheduleZh, /次日 03:30 BJT/);

  const blackFriday = byDateAndKind('2026-11-27', 'early_close');
  assert.ok(blackFriday !== undefined);
  assert.match(blackFriday.nqEsScheduleZh, /次日 02:00 BJT/);
  assert.match(blackFriday.nqEsScheduleZh, /次日 02:15 BJT/);
  assert.match(blackFriday.gcScheduleZh, /次日 02:45 BJT/);

  // Christmas Eve 2026-12-24 (Thu -> half-day early close)
  const christmasEve = byDateAndKind('2026-12-24', 'early_close');
  assert.ok(christmasEve !== undefined);
  assert.match(christmasEve.nqEsScheduleZh, /次日 02:15 BJT/);
  assert.match(christmasEve.gcScheduleZh, /次日 02:45 BJT/);

  // New: xmas_newyear_thin (Dec 23 through Jan 2 weekdays not already full/early close)
  const xmasThinDec23 = byDateAndKind('2026-12-23', 'xmas_newyear_thin');
  assert.ok(xmasThinDec23 !== undefined);
  assert.equal(xmasThinDec23.stars, 3);
  assert.equal(xmasThinDec23.shortBadgeZh, '跨年封盘·低流动');
  assert.equal(byDateAndKind('2026-12-24', 'xmas_newyear_thin'), undefined);
  assert.equal(byDateAndKind('2026-12-25', 'xmas_newyear_thin'), undefined);
  assert.ok(byDateAndKind('2026-01-02', 'xmas_newyear_thin') !== undefined);

  // New: pre_holiday_thin (last US business day before NYSE/CME holiday when not early/full close)
  const preThanksgiving = byDateAndKind('2026-11-25', 'pre_holiday_thin');
  assert.ok(preThanksgiving !== undefined);
  assert.equal(preThanksgiving.stars, 3);
  assert.equal(preThanksgiving.shortBadgeZh, '节前尾盘转差');
  assert.match(preThanksgiving.titleZh, /美国感恩节/);
  assert.ok(byDateAndKind('2026-01-16', 'pre_holiday_thin') !== undefined); // Fri before MLK Day
  assert.equal(byDateAndKind('2026-12-24', 'pre_holiday_thin'), undefined); // Christmas Eve is already early_close

  // New: month_end_rebalance (last US business day of month; 季末调仓 for Mar/Jun/Sep/Dec)
  const decQuarterEnd = byDateAndKind('2026-12-31', 'month_end_rebalance');
  assert.ok(decQuarterEnd !== undefined);
  assert.equal(decQuarterEnd.stars, 3);
  assert.equal(decQuarterEnd.shortBadgeZh, '季末调仓');
  assert.match(decQuarterEnd.liquidityNoteZh, /11:00 ET/);
  assert.match(decQuarterEnd.liquidityNoteZh, /15:50 ET/);

  const mayMonthEnd = byDateAndKind('2026-05-29', 'month_end_rebalance');
  assert.ok(mayMonthEnd !== undefined);
  assert.equal(mayMonthEnd.shortBadgeZh, '月末调仓');

  // New: china_holiday_gc_thin (CNY Eve..Day 6 weekdays & Oct 1..7 weekdays, GC only, 2★)
  const cnyDay1 = byDateAndKind('2026-02-17', 'china_holiday_gc_thin');
  assert.ok(cnyDay1 !== undefined);
  assert.equal(cnyDay1.stars, 2);
  assert.deepEqual(cnyDay1.affectedInstruments, ['GC']);
  assert.equal(cnyDay1.shortBadgeZh, '亚盘黄金偏薄');
  assert.match(cnyDay1.titleZh, /中国春节长假/);

  const nationalDay = byDateAndKind('2026-10-01', 'china_holiday_gc_thin');
  assert.ok(nationalDay !== undefined);
  assert.equal(nationalDay.stars, 2);
  assert.deepEqual(nationalDay.affectedInstruments, ['GC']);
  assert.match(nationalDay.titleZh, /中国国庆长假/);

  // Quadruple Witching 2026-12-18 (and Mar 20, Jun 19, Sep 18)
  for (const date of ['2026-03-20', '2026-06-19', '2026-09-18', '2026-12-18']) {
    const witching = byDateAndKind(date, 'quadruple_witching');
    assert.ok(witching !== undefined, `Expected Quadruple Witching on ${date}`);
    assert.equal(witching.stars, 4);
  }

  // US DST transitions 2026-03-08 & 2026-11-01
  const dstSpring = byDateAndKind('2026-03-08', 'dst_shift');
  const dstFall = byDateAndKind('2026-11-01', 'dst_shift');
  assert.ok(dstSpring !== undefined);
  assert.ok(dstFall !== undefined);
  assert.match(dstSpring.liquidityNoteZh, /20:30 BJT/);
  assert.match(dstFall.liquidityNoteZh, /21:30 BJT/);

  // US Bond Close & UK/EU holiday notices
  assert.ok(byDateAndKind('2026-10-12', 'bond_close_thin') !== undefined);
  assert.ok(byDateAndKind('2026-11-11', 'bond_close_thin') !== undefined);
  assert.ok(byDateAndKind('2026-04-06', 'eu_holiday_thin') !== undefined);
  assert.ok(byDateAndKind('2026-12-28', 'eu_holiday_thin') !== undefined);

  // Cross-year range picks up 2027-01-01 New Year's Day
  const crossYear = getSessionNoticesInRange(toBjtDate('2026-12-15'), toBjtDate('2027-01-14'));
  assert.ok(crossYear.some((n) => n.dateBjt === '2027-01-01' && n.kind === 'full_close'));

  // Direct timezone conversion verification across DST boundary
  assert.equal(formatBjtTime(nyLocalToUtcMs(2026, 7, 15, 8, 30)), '20:30');
  assert.equal(formatBjtTime(nyLocalToUtcMs(2026, 12, 15, 8, 30)), '21:30');
  assert.equal(formatNyTime(Date.parse('2026-12-15T13:30:00Z')), '08:30');
  assert.equal(formatNyTime(Date.parse('2026-07-15T12:30:00Z')), '08:30');
  assert.equal(formatBjtDate(ctLocalToUtcMs(2026, 5, 25, 12, 0)), '2026-05-26');
  assert.equal(formatBjtTime(ctLocalToUtcMs(2026, 5, 25, 12, 0)), '01:00');
  assert.equal(addDaysBjt(toBjtDate('2026-12-31'), 1), '2027-01-01');
});

test('concurrent same-currency releases cluster into 1 concise EventCluster with maxMultAvg', () => {
  const macroEvents = buildMacroEvents([
    makeRaw({
      title: 'Core PPI m/m',
      currency: 'USD',
      utcIso: '2026-12-15T13:30:00Z',
      forecast: '0.2%',
      previous: '0.3%',
    }),
    makeRaw({
      title: 'PPI m/m',
      currency: 'USD',
      utcIso: '2026-12-15T13:30:00Z',
      forecast: '-0.1%',
      previous: '0.3%',
    }),
    makeRaw({
      title: 'Main Refinancing Rate',
      currency: 'EUR',
      utcIso: '2026-12-17T13:15:00Z',
      forecast: '2.15%',
      previous: '2.15%',
    }),
    makeRaw({
      title: 'Deposit Facility Rate',
      currency: 'EUR',
      utcIso: '2026-12-17T13:15:00Z',
      forecast: '2.00%',
      previous: '2.00%',
    }),
    makeRaw({
      title: 'Monetary Policy Statement',
      currency: 'EUR',
      utcIso: '2026-12-17T13:15:00Z',
      forecast: null,
      previous: null,
    }),
    // Empirically demoted 2★ BoE should be excluded from default minStars=3
    makeRaw({
      title: 'Official Bank Rate',
      currency: 'GBP',
      utcIso: '2026-12-17T12:00:00Z',
      forecast: '4.25%',
      previous: '4.00%',
    }),
  ]);

  const clusters = clusterEvents(macroEvents);
  assert.equal(clusters.length, 2);

  const ppiCluster = clusters[0];
  assert.ok(ppiCluster !== undefined);
  assert.equal(ppiCluster.timeBjt, '21:30');
  assert.equal(ppiCluster.maxStars, 3);
  assert.equal(ppiCluster.maxMultAvg, 1.3);
  assert.equal(ppiCluster.compactTitleZh, '美国PPI/核心PPI');
  assert.equal(ppiCluster.eventIds.length, 2);

  const ecbCluster = clusters[1];
  assert.ok(ecbCluster !== undefined);
  assert.equal(ecbCluster.timeBjt, '21:15');
  assert.equal(ecbCluster.maxStars, 3);
  assert.equal(ecbCluster.maxMultAvg, 1.3);
  assert.equal(ecbCluster.compactTitleZh, '欧洲央行利率决议');
  // Main Refinancing Rate & Deposit Facility Rate deduplicate on ruleId='ecb-rate', leaving ecb-rate + ecb-policy-statement
  assert.equal(ecbCluster.eventIds.length, 2);
});

test('buildFeedSnapshot derives day risk levels across macro, holiday, and informational liquidity days', () => {
  const nowMs = bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 8, 0);
  const snapshot = buildFeedSnapshot({
    nowMs,
    rawEvents: [
      makeRaw({ title: 'Core PPI m/m', utcIso: '2026-12-15T13:30:00Z' }),
      makeRaw({ title: 'PPI m/m', utcIso: '2026-12-15T13:30:00Z' }),
      makeRaw({ title: 'ISM Manufacturing PMI', utcIso: '2026-12-16T15:00:00Z' }),
      makeRaw({ title: 'CPI y/y', utcIso: '2026-12-17T13:30:00Z' }),
      makeRaw({ title: 'Main Refinancing Rate', currency: 'EUR', utcIso: '2026-12-21T13:15:00Z' }),
      makeRaw({ title: 'Official Bank Rate', currency: 'GBP', utcIso: '2026-12-22T12:00:00Z' }),
    ],
    sources: {
      primary: 'forexfactory',
      secondary: null,
      fetchedAtUtc: toUtcIsoString(nowMs),
      warnings: [],
    },
  });

  assert.equal(snapshot.days.length, 14);
  assert.equal(snapshot.marketVolatility, null);
  const findDay = (date: string) => snapshot.days.find((d) => d.dateBjt === date);

  assert.equal(findDay('2026-12-15')?.riskLevel, 'elevated'); // 3★ PPI
  assert.equal(findDay('2026-12-16')?.riskLevel, 'high'); // 4★ ISM Mfg
  assert.equal(findDay('2026-12-17')?.riskLevel, 'extreme'); // 5★ CPI
  assert.equal(findDay('2026-12-18')?.riskLevel, 'high'); // Quadruple Witching
  assert.equal(findDay('2026-12-21')?.riskLevel, 'elevated'); // 3★ ECB (empirically calibrated)
  assert.equal(findDay('2026-12-22')?.riskLevel, 'calm'); // 2★ BoE excluded from 3★+ default feed
  assert.equal(findDay('2026-12-23')?.riskLevel, 'holiday_thin'); // xmas_newyear_thin
  assert.equal(findDay('2026-12-24')?.riskLevel, 'holiday_thin'); // Christmas Eve early close
  assert.equal(findDay('2026-12-25')?.riskLevel, 'holiday_closed'); // Christmas Day full close
  assert.equal(findDay('2026-12-28')?.riskLevel, 'holiday_thin'); // Xmas week + UK Boxing Day

  // Informational notices (month_end_rebalance & china_holiday_gc_thin) surface without over-alarming calm days
  const cnyMs = bjtDateTimeToUtcMs(toBjtDate('2026-02-17'), 8, 0);
  const cnySnapshot = buildFeedSnapshot({
    nowMs: cnyMs,
    rawEvents: [],
    windowDays: 1,
    sources: {
      primary: 'forexfactory',
      secondary: null,
      fetchedAtUtc: toUtcIsoString(cnyMs),
      warnings: [],
    },
  });
  const cnyDay = cnySnapshot.days[0];
  assert.ok(cnyDay !== undefined);
  assert.equal(cnyDay.riskLevel, 'calm');
  assert.ok(cnyDay.notices.some((n) => n.kind === 'china_holiday_gc_thin'));
  assert.match(cnyDay.sessionStatusZh, /中国春节长假/);

  const monthEndMs = bjtDateTimeToUtcMs(toBjtDate('2026-05-29'), 8, 0);
  const monthEndSnapshot = buildFeedSnapshot({
    nowMs: monthEndMs,
    rawEvents: [],
    windowDays: 1,
    sources: {
      primary: 'forexfactory',
      secondary: null,
      fetchedAtUtc: toUtcIsoString(monthEndMs),
      warnings: [],
    },
  });
  const monthEndDay = monthEndSnapshot.days[0];
  assert.ok(monthEndDay !== undefined);
  assert.equal(monthEndDay.riskLevel, 'calm');
  assert.ok(monthEndDay.notices.some((n) => n.kind === 'month_end_rebalance'));
  assert.match(monthEndDay.sessionStatusZh, /月末\/季末最后交易日/);

  const preThanksgivingMs = bjtDateTimeToUtcMs(toBjtDate('2026-11-25'), 8, 0);
  const preThanksgivingSnap = buildFeedSnapshot({
    nowMs: preThanksgivingMs,
    rawEvents: [],
    windowDays: 1,
    sources: {
      primary: 'forexfactory',
      secondary: null,
      fetchedAtUtc: toUtcIsoString(preThanksgivingMs),
      warnings: [],
    },
  });
  assert.equal(preThanksgivingSnap.days[0]?.riskLevel, 'holiday_thin');
});

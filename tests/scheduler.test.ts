import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatMorningBriefText,
  formatPreEventAlertText,
} from '../src/domain/formatter.ts';
import {
  createEmptyLedger,
  DEFAULT_SCHEDULER_CONFIG,
  markDispatched,
  planPendingDispatches,
  pruneOldLedgerEntries,
} from '../src/domain/scheduler.ts';
import { buildFeedSnapshot } from '../src/domain/snapshot.ts';
import { bjtDateTimeToUtcMs } from '../src/domain/time.ts';
import {
  toAlertKey,
  toBjtDate,
  toUtcIsoString,
  type MarketVolatilitySnapshot,
  type RawFeedEvent,
} from '../src/domain/types.ts';

function buildSampleSnapshot(
  anchorDate: string,
  rawEvents: readonly RawFeedEvent[],
  marketVolatility: MarketVolatilitySnapshot | null = null,
) {
  const anchorMs = bjtDateTimeToUtcMs(toBjtDate(anchorDate), 0, 0);
  return buildFeedSnapshot({
    nowMs: anchorMs,
    rawEvents,
    marketVolatility,
    sources: {
      primary: 'forexfactory',
      secondary: null,
      fetchedAtUtc: toUtcIsoString(anchorMs),
      warnings: [],
    },
  });
}

test('08:00 BJT morning brief fires once, includes dual-time/mult/CBOE/Pre-FOMC, and stays idempotent at 08:05', () => {
  const sampleVolatility: MarketVolatilitySnapshot = {
    asOfDate: '2026-12-14',
    vix: {
      symbol: 'VIX',
      close: 24.61,
      changePct: 5.2,
      percentile1y: 88,
      tradeDate: '2026-12-14',
    },
    vix9d: {
      symbol: 'VIX9D',
      close: 25.27,
      changePct: 7.8,
      percentile1y: 91,
      tradeDate: '2026-12-14',
    },
    vxn: {
      symbol: 'VXN',
      close: 31.72,
      changePct: 4.1,
      percentile1y: 84,
      tradeDate: '2026-12-14',
    },
    gvz: {
      symbol: 'GVZ',
      close: 30.58,
      changePct: 2.4,
      percentile1y: 92,
      tradeDate: '2026-12-14',
    },
    isTermStructureInverted: true,
    inversionSpread: 0.66,
    summaryZh:
      '标普 VIX 24.61（+5.2%，1年88%分位） | 纳指 VXN 31.72 | 黄金 GVZ 30.58 | ⚠ 期限结构倒挂 VIX9D 25.27 > VIX 24.61（+0.66）',
  };

  const snapshot = buildSampleSnapshot(
    '2026-12-15',
    [
      {
        utcMs: Date.parse('2026-12-15T13:30:00Z'),
        currency: 'USD',
        title: 'Core PPI m/m',
        upstreamTier: 'high',
        forecast: '0.2%',
        previous: '0.3%',
        actual: null,
        source: 'forexfactory',
      },
      {
        utcMs: Date.parse('2026-12-15T13:30:00Z'),
        currency: 'USD',
        title: 'PPI m/m',
        upstreamTier: 'high',
        forecast: '-0.1%',
        previous: '0.3%',
        actual: null,
        source: 'forexfactory',
      },
    ],
    sampleVolatility,
  );

  // Outside window before 08:00
  const at0759 = bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 7, 59);
  assert.equal(
    planPendingDispatches({ nowMs: at0759, snapshot, ledger: createEmptyLedger() }).length,
    0,
  );

  // Inside window at 08:00
  const at0800 = bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 8, 0);
  const firstRun = planPendingDispatches({
    nowMs: at0800,
    snapshot,
    ledger: createEmptyLedger(),
  });
  assert.equal(firstRun.length, 1);
  const dispatch = firstRun[0];
  assert.ok(dispatch !== undefined && dispatch.kind === 'morning_brief');
  assert.equal(dispatch.alertKey, 'morning:2026-12-15');
  assert.deepEqual(dispatch.marketVolatility, sampleVolatility);

  const text = formatMorningBriefText(
    dispatch.briefing,
    dispatch.upcomingNotices,
    dispatch.marketVolatility,
  );
  assert.match(text, /【NQ\/ES\/GC 交易日晨报 2026-12-15 周二】/);
  assert.match(
    text,
    /21:30（纽约 08:30） ★★★☆☆ 美国核心PPI月率 \[NQ\/ES\/GC\] \| 实测 1\.3× \(NQ 1\.4×\/ES 1\.3×\/GC 1\.2×\)/,
  );
  assert.match(text, /2026-12-18 周五：美股四巫日/);
  assert.match(text, /■ 市场恐慌温度计（CBOE 昨日收盘）/);
  assert.match(text, /标普 VIX 24\.61（\+5\.2%，1年88%分位） \| 纳指 VXN 31\.72 \| 黄金 GVZ 30\.58/);
  assert.match(text, /⚠ 期限结构倒挂：VIX9D 25\.27 > VIX 24\.61（\+0\.66）/);
  assert.doesNotMatch(text, /\*\*|###/, 'WeCom personal plugin text must not include Markdown syntax');

  // Re-run at 08:05 with ledger updated must NOT repeat
  const updatedLedger = markDispatched(
    createEmptyLedger(),
    dispatch.alertKey,
    toUtcIsoString(at0800),
  );
  const at0805 = bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 8, 5);
  assert.equal(
    planPendingDispatches({ nowMs: at0805, snapshot, ledger: updatedLedger }).length,
    0,
  );

  // Outside window at 08:35
  const at0835 = bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 8, 35);
  assert.equal(
    planPendingDispatches({ nowMs: at0835, snapshot, ledger: createEmptyLedger() }).length,
    0,
  );

  // Pre-FOMC quiet reminder appears when today has a 5★ FOMC rate decision
  const fomcSnapshot = buildSampleSnapshot('2026-12-16', [
    {
      utcMs: Date.parse('2026-12-16T15:00:00Z'), // 23:00 BJT same day
      currency: 'USD',
      title: 'Federal Funds Rate',
      upstreamTier: 'high',
      forecast: '3.75%',
      previous: '4.00%',
      actual: null,
      source: 'forexfactory',
    },
  ]);
  const fomcDay = fomcSnapshot.days[0];
  assert.ok(fomcDay !== undefined);
  const fomcBrief = formatMorningBriefText(fomcDay, [], null);
  assert.match(fomcBrief, /Pre-FOMC 会前偏静提醒/);
  assert.match(fomcBrief, /实测 3\.5× \(NQ 2\.6×\/ES 2\.7×\/GC 5\.2×\)/);
  assert.doesNotMatch(fomcBrief, /\*\*|###/);
});

test('morning brief skips normal weekends but fires on US DST transition Sunday', () => {
  // Normal Saturday 2026-12-19
  const decSnapshot = buildSampleSnapshot('2026-12-15', []);
  const sat0800 = bjtDateTimeToUtcMs(toBjtDate('2026-12-19'), 8, 0);
  assert.equal(
    planPendingDispatches({ nowMs: sat0800, snapshot: decSnapshot, ledger: createEmptyLedger() }).length,
    0,
  );

  // DST Sunday 2026-03-08
  const dstSnapshot = buildSampleSnapshot('2026-03-08', []);
  const dstSun0800 = bjtDateTimeToUtcMs(toBjtDate('2026-03-08'), 8, 0);
  const dispatches = planPendingDispatches({
    nowMs: dstSun0800,
    snapshot: dstSnapshot,
    ledger: createEmptyLedger(),
  });
  assert.equal(dispatches.length, 1);
  assert.equal(dispatches[0]?.kind, 'morning_brief');
  assert.equal(dispatches[0]?.alertKey, 'morning:2026-03-08');
});

test('T-60min pre-event alert enforces [45, 65] window, star threshold, empirical tips, demoted noise suppression, and midnight rollover', () => {
  const snapshot = buildSampleSnapshot('2026-12-15', [
    {
      utcMs: Date.parse('2026-12-15T13:30:00Z'), // 21:30 BJT / 08:30 NY
      currency: 'USD',
      title: 'Core PPI m/m',
      upstreamTier: 'high',
      forecast: '0.2%',
      previous: '0.3%',
      actual: null,
      source: 'forexfactory',
    },
    {
      utcMs: Date.parse('2026-12-15T13:30:00Z'), // 21:30 BJT
      currency: 'USD',
      title: 'PPI m/m',
      upstreamTier: 'high',
      forecast: '-0.1%',
      previous: '0.3%',
      actual: null,
      source: 'forexfactory',
    },
    {
      utcMs: Date.parse('2026-12-15T15:00:00Z'), // 23:00 BJT — demoted 2★ should NOT alert!
      currency: 'USD',
      title: 'Unemployment Claims',
      upstreamTier: 'medium',
      forecast: '220K',
      previous: '218K',
      actual: null,
      source: 'forexfactory',
    },
    {
      utcMs: Date.parse('2026-12-15T15:00:00Z'), // 23:00 BJT — demoted 1★ should NOT alert!
      currency: 'USD',
      title: 'Durable Goods Orders m/m',
      upstreamTier: 'high',
      forecast: '0.4%',
      previous: '-0.2%',
      actual: null,
      source: 'forexfactory',
    },
    {
      utcMs: Date.parse('2026-12-15T16:30:00Z'), // 2026-12-16 00:30 BJT (next BJT day!)
      currency: 'USD',
      title: 'Federal Funds Rate',
      upstreamTier: 'high',
      forecast: '3.75%',
      previous: '4.00%',
      actual: null,
      source: 'forexfactory',
    },
  ]);

  // 66 minutes before 21:30 BJT (20:24 BJT) -> outside window
  assert.equal(
    planPendingDispatches({
      nowMs: bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 20, 24),
      snapshot,
      ledger: createEmptyLedger(),
    }).length,
    0,
  );

  // 44 minutes before 21:30 BJT (20:46 BJT) -> outside window
  assert.equal(
    planPendingDispatches({
      nowMs: bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 20, 46),
      snapshot,
      ledger: createEmptyLedger(),
    }).length,
    0,
  );

  // 60 minutes before demoted 2★ Claims / 1★ Durable Goods (22:00 BJT) -> ZERO alerts!
  assert.equal(
    planPendingDispatches({
      nowMs: bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 22, 0),
      snapshot,
      ledger: createEmptyLedger(),
    }).length,
    0,
  );

  // Exactly 60 minutes before 21:30 BJT (20:30 BJT) -> fires 1 clustered alert
  const at2030 = bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 20, 30);
  const planned = planPendingDispatches({
    nowMs: at2030,
    snapshot,
    ledger: createEmptyLedger(),
  });
  assert.equal(planned.length, 1);
  const preAlert = planned[0];
  assert.ok(preAlert !== undefined && preAlert.kind === 'pre_event_60m');
  assert.equal(preAlert.alertKey, 'pre60:2026-12-15T13:30Z:USD');
  assert.equal(preAlert.minutesUntil, 60);
  assert.equal(preAlert.cluster.compactTitleZh, '美国PPI/核心PPI');
  assert.equal(preAlert.cluster.maxMultAvg, 1.3);
  assert.equal(preAlert.events.length, 2);

  const alertText = formatPreEventAlertText(preAlert);
  assert.match(alertText, /【距发布约 60 分钟】 北京时间 21:30（纽约 08:30） 重点数据预警/);
  assert.match(alertText, /★★★☆☆ 美国PPI\/核心PPI \[NQ\/ES\/GC\]/);
  assert.match(alertText, /历史 1h 波幅约平时 1\.3×：NQ 1\.4× \/ ES 1\.3× \/ GC 1\.2×/);
  assert.match(alertText, /美国核心PPI月率/);
  assert.match(alertText, /美国PPI月率/);
  assert.match(alertText, /交易要点：CPI 上游指标/);
  assert.match(alertText, /3★ 常规催化/);
  assert.doesNotMatch(alertText, /\*\*|###/);

  // Recorded in ledger -> skipped on subsequent run
  const ledgerWithAlert = markDispatched(
    createEmptyLedger(),
    preAlert.alertKey,
    toUtcIsoString(at2030),
  );
  assert.equal(
    planPendingDispatches({
      nowMs: bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 20, 35),
      snapshot,
      ledger: ledgerWithAlert,
    }).length,
    0,
  );

  // Respects minPreAlertStars: 4 skips 3★ PPI cluster
  assert.equal(
    planPendingDispatches({
      nowMs: at2030,
      snapshot,
      ledger: createEmptyLedger(),
      config: { ...DEFAULT_SCHEDULER_CONFIG, minPreAlertStars: 4 },
    }).length,
    0,
  );

  // Midnight rollover: 23:30 BJT on Dec 15 catches 00:30 BJT Dec 16 FOMC cluster
  const at2330 = bjtDateTimeToUtcMs(toBjtDate('2026-12-15'), 23, 30);
  const overnight = planPendingDispatches({
    nowMs: at2330,
    snapshot,
    ledger: createEmptyLedger(),
  });
  assert.equal(overnight.length, 1);
  assert.equal(overnight[0]?.alertKey, 'pre60:2026-12-15T16:30Z:USD');
});

test('pruneOldLedgerEntries removes expired keys and retains recent keys', () => {
  const nowMs = Date.parse('2026-12-15T12:00:00Z');
  let ledger = createEmptyLedger();
  ledger = markDispatched(
    ledger,
    toAlertKey('morning:2026-11-20'),
    toUtcIsoString(Date.parse('2026-11-20T00:00:00Z')),
  );
  ledger = markDispatched(
    ledger,
    toAlertKey('morning:2026-12-14'),
    toUtcIsoString(Date.parse('2026-12-14T00:00:00Z')),
  );

  const pruned = pruneOldLedgerEntries(ledger, nowMs, 14);
  assert.equal(Object.hasOwn(pruned.sent, 'morning:2026-11-20'), false);
  assert.equal(Object.hasOwn(pruned.sent, 'morning:2026-12-14'), true);
});

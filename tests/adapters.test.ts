import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buildMarketVolatilitySnapshot,
  computeCboeReading,
  loadCboeVolatility,
  parseCboeCsv,
  parseMarketVolatilitySnapshot,
} from '../src/adapters/cboe.ts';
import {
  loadFeedEvents,
  mergeFeedEvents,
  parseForexFactoryPayload,
  parseTradingViewPayload,
} from '../src/adapters/feeds.ts';
import { loadLedger, saveLedgerAtomic } from '../src/adapters/ledger.ts';
import {
  createWeComClient,
  parseWeComConfigFromEnv,
  truncateWeComText,
  WeComError,
} from '../src/adapters/wecom.ts';
import { createEmptyLedger, markDispatched } from '../src/domain/scheduler.ts';
import { toAlertKey, toUtcIsoString } from '../src/domain/types.ts';

async function startLocalServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ readonly baseUrl: string; readonly close: () => Promise<void> }> {
  const server = createServer(handler);
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  if (addr === null || typeof addr === 'string') {
    throw new Error('Unexpected server address');
  }
  const info: AddressInfo = addr;

  return {
    baseUrl: `http://127.0.0.1:${String(info.port)}`,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.closeAllConnections();
        server.close((err) => (err !== undefined ? rejectClose(err) : resolveClose()));
      }),
  };
}

async function readRequestBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

test('boundary parsers reject malformed payloads safely and skip invalid rows without crashing', () => {
  const ffBadRoot = parseForexFactoryPayload({ not: 'an array' });
  assert.equal(ffBadRoot.ok, false);

  const ffBadNull = parseForexFactoryPayload(null);
  assert.equal(ffBadNull.ok, false);

  const ffMixed = parseForexFactoryPayload([
    null,
    { title: 'Broken', country: 'ALL', date: '2026-12-15T13:30:00Z', impact: 'High' },
    { title: 'BadDate', country: 'USD', date: 'not-a-date', impact: 'High' },
    { title: 'Bank Holiday', country: 'USD', date: '2026-12-25T00:00:00Z', impact: 'Holiday' },
    {
      title: 'Core PPI m/m',
      country: 'USD',
      date: '2026-12-15T08:30:00-05:00',
      impact: 'High',
      forecast: '0.2%',
      previous: '0.3%',
    },
  ]);
  assert.equal(ffMixed.ok, true);
  if (ffMixed.ok) {
    assert.equal(ffMixed.events.length, 1);
    assert.equal(ffMixed.skippedCount, 4);
    assert.equal(ffMixed.events[0]?.title, 'Core PPI m/m');
  }

  const tvBadRoot = parseTradingViewPayload('oops');
  assert.equal(tvBadRoot.ok, false);

  const tvMissingResult = parseTradingViewPayload({ status: 'ok' });
  assert.equal(tvMissingResult.ok, false);

  const tvMixed = parseTradingViewPayload({
    result: [
      'bad-item',
      {
        title: 'Core PPI MoM',
        country: 'US',
        date: '2026-12-15T13:30:00Z',
        importance: 1,
        forecast: 0.2,
        previous: 0.3,
        unit: '%',
      },
      {
        title: '10-Year Note Auction',
        currency: 'USD',
        date: '2026-12-16T18:00:00Z',
        importance: 0,
        forecast: null,
        previous: 4.15,
        unit: '%',
      },
    ],
  });
  assert.equal(tvMixed.ok, true);
  if (tvMixed.ok) {
    assert.equal(tvMixed.events.length, 2);
    assert.equal(tvMixed.skippedCount, 1);
    assert.equal(tvMixed.events[0]?.forecast, '0.2%');
    assert.equal(tvMixed.events[1]?.title, '10-Year Note Auction');
  }
});

test('mergeFeedEvents prefers ForexFactory, backfills missing forecast, and retains unique TradingView auctions', () => {
  const ffParsed = parseForexFactoryPayload([
    {
      title: 'Core PPI m/m',
      country: 'USD',
      date: '2026-12-15T08:30:00-05:00',
      impact: 'High',
      forecast: '',
      previous: '0.3%',
    },
  ]);
  const tvParsed = parseTradingViewPayload({
    result: [
      {
        title: 'Core PPI MoM',
        country: 'US',
        date: '2026-12-15T13:30:00Z',
        importance: 1,
        forecast: 0.2,
        previous: 0.3,
        unit: '%',
      },
      {
        title: '10-Year Note Auction',
        country: 'US',
        date: '2026-12-16T18:00:00Z',
        importance: 0,
        forecast: null,
        previous: 4.18,
        unit: '%',
      },
    ],
  });

  assert.equal(ffParsed.ok, true);
  assert.equal(tvParsed.ok, true);
  if (!ffParsed.ok || !tvParsed.ok) {
    return;
  }

  const merged = mergeFeedEvents(ffParsed.events, tvParsed.events);
  assert.equal(merged.length, 2);
  assert.equal(merged[0]?.source, 'forexfactory');
  assert.equal(merged[0]?.forecast, '0.2%');
  assert.equal(merged[1]?.source, 'tradingview');
  assert.equal(merged[1]?.title, '10-Year Note Auction');
});

test('loadFeedEvents caches results on disk and degrades gracefully when secondary feed fails', async (t) => {
  const tempDir = await mkdtemp(join(tmpdir(), 'macro-radar-feeds-'));
  t.after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  let ffCalls = 0;
  let tvCalls = 0;

  const server = await startLocalServer((req, res) => {
    const reqUrl = req.url ?? '';
    if (reqUrl.startsWith('/ff')) {
      ffCalls += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            title: 'PPI m/m',
            country: 'USD',
            date: '2026-12-15T08:30:00-05:00',
            impact: 'High',
            forecast: '-0.1%',
            previous: '0.3%',
          },
        ]),
      );
      return;
    }
    tvCalls += 1;
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    res.end('Upstream unavailable');
  });
  t.after(async () => {
    await server.close();
  });

  const cachePath = join(tempDir, 'feeds-cache.json');
  const nowMs = Date.parse('2026-12-15T12:00:00Z');

  const first = await loadFeedEvents({
    nowMs,
    cachePath,
    cacheTtlMinutes: 180,
    ffUrl: `${server.baseUrl}/ff`,
    tvUrlBase: `${server.baseUrl}/tv`,
  });
  assert.equal(first.fromCache, false);
  assert.equal(first.sources.primary, 'forexfactory');
  assert.equal(first.sources.secondary, null);
  assert.equal(first.sources.warnings.length, 1);
  assert.equal(first.events.length, 1);
  assert.equal(ffCalls, 1);
  assert.equal(tvCalls, 1);

  // Within TTL -> served from disk cache with zero additional network requests
  const second = await loadFeedEvents({
    nowMs: nowMs + 30 * 60_000,
    cachePath,
    cacheTtlMinutes: 180,
    ffUrl: `${server.baseUrl}/ff`,
    tvUrlBase: `${server.baseUrl}/tv`,
  });
  assert.equal(second.fromCache, true);
  assert.equal(ffCalls, 1);
  assert.equal(tvCalls, 1);
});

test('atomic delivery ledger round-trips safely and handles missing file', async (t) => {
  const tempDir = await mkdtemp(join(tmpdir(), 'macro-radar-ledger-'));
  t.after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  const ledgerPath = join(tempDir, 'nested', 'delivery-ledger.json');

  const initial = await loadLedger(ledgerPath);
  assert.deepEqual(initial, createEmptyLedger());

  const updated = markDispatched(
    initial,
    toAlertKey('morning:2026-12-15'),
    toUtcIsoString(Date.parse('2026-12-15T00:00:00Z')),
  );
  await saveLedgerAtomic(ledgerPath, updated);

  const reloaded = await loadLedger(ledgerPath);
  assert.deepEqual(reloaded, updated);
});

test('WeCom adapter fetches/caches token, sends msgtype text, retries on 42001, and reports 60020 IP whitelist error', async (t) => {
  let tokenFetches = 0;
  let sendCalls = 0;
  let nextMode: 'ok' | 'expired_once' | 'ip_blocked' = 'ok';
  const receivedBodies: unknown[] = [];

  const server = await startLocalServer((req, res) => {
    const reqUrl = req.url ?? '';
    if (reqUrl.startsWith('/cgi-bin/gettoken')) {
      tokenFetches += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          errcode: 0,
          errmsg: 'ok',
          access_token: `tok_${String(tokenFetches)}`,
          expires_in: 7200,
        }),
      );
      return;
    }

    if (reqUrl.startsWith('/cgi-bin/message/send')) {
      sendCalls += 1;
      void readRequestBody(req).then((rawBody) => {
        receivedBodies.push(JSON.parse(rawBody));

        if (nextMode === 'expired_once') {
          nextMode = 'ok';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ errcode: 42001, errmsg: 'access_token expired' }));
          return;
        }

        if (nextMode === 'ip_blocked') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              errcode: 60020,
              errmsg:
                'not allow to access from your ip, hint: [abc], from ip: 203.0.113.42, more info at https://open.work.weixin.qq.com',
            }),
          );
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ errcode: 0, errmsg: 'ok', msgid: `msg_${String(sendCalls)}` }));
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });
  t.after(async () => {
    await server.close();
  });

  const parsedEnv = parseWeComConfigFromEnv({
    WECOM_CORP_ID: 'ww_test_corp',
    WECOM_AGENT_ID: '1000002',
    WECOM_SECRET: 'test_secret',
    WECOM_TO_USER: '@all',
    WECOM_API_BASE: server.baseUrl,
  });
  assert.equal(parsedEnv.ok, true);
  if (!parsedEnv.ok) {
    return;
  }

  const client = createWeComClient(parsedEnv.config);

  // Two sends share cached token (only 1 gettoken call)
  const res1 = await client.sendText('第一条测试消息');
  const res2 = await client.sendText('第二条测试消息');
  assert.equal(res1.msgid, 'msg_1');
  assert.equal(res2.msgid, 'msg_2');
  assert.equal(tokenFetches, 1);

  assert.deepEqual(receivedBodies[0], {
    touser: '@all',
    msgtype: 'text',
    agentid: 1000002,
    text: { content: '第一条测试消息' },
    safe: 0,
  });

  // Token invalidation retry on 42001
  nextMode = 'expired_once';
  const res3 = await client.sendText('令牌过期重发测试');
  assert.equal(tokenFetches, 2);
  assert.equal(res3.msgid, 'msg_4');

  // 60020 IP whitelist error surfaces egress IP and remediation instructions
  nextMode = 'ip_blocked';
  await assert.rejects(
    async () => {
      await client.sendText('触发 60020 测试');
    },
    (error: unknown) => {
      assert.ok(error instanceof WeComError);
      assert.equal(error.kind, 'ip_not_whitelisted');
      assert.equal(error.code, 60020);
      assert.equal(error.egressIp, '203.0.113.42');
      assert.match(error.message, /企业可信IP/);
      assert.match(error.message, /WECOM_API_BASE/);
      return true;
    },
  );

  // Byte-safe truncation for multi-byte UTF-8 text
  const oversized = '中'.repeat(1000);
  const truncated = truncateWeComText(oversized, 2040);
  assert.ok(Buffer.byteLength(truncated, 'utf8') <= 2040);
  assert.match(truncated, /内容已截断/);
});

test('parseCboeCsv supports 5-column OHLC and 2-column GVZ, 1-year percentile, and term-structure inversion', () => {
  // 5-column OHLC CSV with duplicate date, blank/bad rows, and unsorted entries
  const ohlcCsv = [
    'DATE,OPEN,HIGH,LOW,CLOSE',
    '12/10/2026,18.00,19.00,17.50,18.00',
    '12/11/2026,19.00,21.00,18.50,20.00',
    'not-a-date,1,2,3,4',
    '12/12/2026,20.00,22.00,19.50,0',
    '12/14/2026,22.00,25.00,21.50,24.00',
    '12/14/2026,22.00,25.50,21.50,24.61',
  ].join('\n');

  const vixRows = parseCboeCsv(ohlcCsv);
  assert.equal(vixRows.length, 3);
  assert.deepEqual(
    vixRows.map((r) => [r.tradeDate, r.close]),
    [
      ['2026-12-10', 18],
      ['2026-12-11', 20],
      ['2026-12-14', 24.61],
    ],
  );

  const vixReading = computeCboeReading('VIX', vixRows);
  assert.ok(vixReading !== null);
  assert.equal(vixReading.close, 24.61);
  assert.equal(vixReading.changePct, 23.1); // (24.61 - 20) / 20 * 100 = 23.05 -> 23.1
  assert.equal(vixReading.percentile1y, 100);
  assert.equal(vixReading.tradeDate, '2026-12-14');

  // 2-column GVZ CSV format (verified on GVZ_History.csv)
  const gvzCsv = [
    '\uFEFFDATE,GVZ',
    '12/10/2026,28.000000',
    '12/11/2026,30.000000',
    '12/14/2026,30.580000',
  ].join('\r\n');
  const gvzRows = parseCboeCsv(gvzCsv);
  assert.equal(gvzRows.length, 3);
  const gvzReading = computeCboeReading('GVZ', gvzRows);
  assert.ok(gvzReading !== null);
  assert.equal(gvzReading.close, 30.58);
  assert.equal(gvzReading.changePct, 1.9);
  assert.equal(gvzReading.percentile1y, 100);

  // 1-year percentile uses trailing 252 trading days only
  const longSeriesLines = ['DATE,CLOSE'];
  const startMs = Date.parse('2025-01-01T00:00:00Z');
  for (let i = 0; i < 300; i += 1) {
    const iso = new Date(startMs + i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    // Old rows (first 48) are huge (99), last 252 rows climb 10..261, ending at 135.5 (~50%)
    const value = i < 48 ? 99 : i === 299 ? 135.5 : 10 + (i - 48);
    longSeriesLines.push(`${iso},${String(value)}`);
  }
  const longReading = computeCboeReading('VXN', parseCboeCsv(longSeriesLines.join('\n')));
  assert.ok(longReading !== null);
  assert.equal(longReading.percentile1y, 50);

  // Term-structure inversion detection: VIX9D > VIX
  const vix9dReading = computeCboeReading('VIX9D', [
    { tradeDate: '2026-12-11', close: 22.0 },
    { tradeDate: '2026-12-14', close: 25.27 },
  ]);
  const invertedSnap = buildMarketVolatilitySnapshot({
    vix: vixReading,
    vix9d: vix9dReading,
    vxn: null,
    gvz: gvzReading,
  });
  assert.ok(invertedSnap !== null);
  assert.equal(invertedSnap.isTermStructureInverted, true);
  assert.equal(invertedSnap.inversionSpread, 0.66);
  assert.match(invertedSnap.summaryZh, /期限结构倒挂/);

  // Non-inverted term structure: VIX9D <= VIX
  const calmSnap = buildMarketVolatilitySnapshot({
    vix: vixReading,
    vix9d: { symbol: 'VIX9D', close: 22.11, changePct: -1.2, percentile1y: 45, tradeDate: '2026-12-14' },
    vxn: null,
    gvz: null,
  });
  assert.ok(calmSnap !== null);
  assert.equal(calmSnap.isTermStructureInverted, false);
  assert.equal(calmSnap.inversionSpread, -2.5);
  assert.doesNotMatch(calmSnap.summaryZh, /期限结构倒挂/);

  // Boundary parser validates snapshot and rejects malformed objects
  assert.deepEqual(parseMarketVolatilitySnapshot(invertedSnap), invertedSnap);
  assert.equal(parseMarketVolatilitySnapshot({ bad: true }), null);
});

test('loadCboeVolatility fetches over HTTP, caches on disk for 6h, and degrades gracefully on upstream outage', async (t) => {
  const tempDir = await mkdtemp(join(tmpdir(), 'macro-radar-cboe-'));
  t.after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  let mode: 'ok' | 'down' = 'ok';
  let hits = 0;

  const payloads: Readonly<Record<string, string>> = {
    '/VIX_History.csv': [
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '12/11/2026,21.0,23.0,20.5,22.00',
      '12/14/2026,22.5,25.0,22.0,24.61',
    ].join('\n'),
    '/VIX9D_History.csv': [
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '12/11/2026,20.5,22.5,20.0,21.50',
      '12/14/2026,23.0,26.0,22.5,25.27',
    ].join('\n'),
    '/VXN_History.csv': [
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '12/11/2026,29.0,30.5,28.5,30.10',
      '12/14/2026,30.5,32.0,30.0,31.72',
    ].join('\n'),
    '/GVZ_History.csv': ['DATE,GVZ', '12/11/2026,29.500000', '12/14/2026,30.580000'].join('\n'),
  };

  const server = await startLocalServer((req, res) => {
    hits += 1;
    if (mode === 'down') {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('CBOE CDN unavailable');
      return;
    }
    const body = payloads[req.url ?? ''];
    if (body === undefined) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/csv' });
    res.end(body);
  });
  t.after(async () => {
    await server.close();
  });

  const urls = {
    VIX: `${server.baseUrl}/VIX_History.csv`,
    VIX9D: `${server.baseUrl}/VIX9D_History.csv`,
    VXN: `${server.baseUrl}/VXN_History.csv`,
    GVZ: `${server.baseUrl}/GVZ_History.csv`,
  };

  const cachePath = join(tempDir, 'cboe-cache.json');
  const nowMs = Date.parse('2026-12-15T00:00:00Z');

  // 1. Cold fetch succeeds across all 4 series
  const first = await loadCboeVolatility({ nowMs, cachePath, cacheTtlMinutes: 360, urls });
  assert.equal(first.fromCache, false);
  assert.equal(first.warning, null);
  assert.ok(first.volatility !== null);
  assert.equal(first.volatility.asOfDate, '2026-12-14');
  assert.equal(first.volatility.vix?.close, 24.61);
  assert.equal(first.volatility.vix9d?.close, 25.27);
  assert.equal(first.volatility.vxn?.close, 31.72);
  assert.equal(first.volatility.gvz?.close, 30.58);
  assert.equal(first.volatility.isTermStructureInverted, true);
  assert.equal(first.volatility.inversionSpread, 0.66);
  assert.equal(hits, 4);

  // 2. Within 6h TTL -> served from disk cache with 0 additional HTTP requests
  const second = await loadCboeVolatility({
    nowMs: nowMs + 60 * 60_000,
    cachePath,
    cacheTtlMinutes: 360,
    urls,
  });
  assert.equal(second.fromCache, true);
  assert.equal(second.warning, null);
  assert.deepEqual(second.volatility, first.volatility);
  assert.equal(hits, 4);

  // 3. After TTL expires with upstream outage -> falls back to stale cache with warning
  mode = 'down';
  const staleFallback = await loadCboeVolatility({
    nowMs: nowMs + 7 * 60 * 60_000,
    cachePath,
    cacheTtlMinutes: 360,
    urls,
  });
  assert.equal(staleFallback.fromCache, true);
  assert.ok(staleFallback.warning !== null);
  assert.match(staleFallback.warning, /stale cache/);
  assert.deepEqual(staleFallback.volatility, first.volatility);

  // 4. Cold outage with no cache -> degrades gracefully to { volatility: null, warning } without throwing
  const coldOutage = await loadCboeVolatility({
    nowMs,
    cachePath: join(tempDir, 'nonexistent-cboe-cache.json'),
    cacheTtlMinutes: 360,
    urls,
  });
  assert.equal(coldOutage.fromCache, false);
  assert.equal(coldOutage.volatility, null);
  assert.ok(coldOutage.warning !== null);
  assert.match(coldOutage.warning, /CBOE fetch failed/);
});

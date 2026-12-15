import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CBOE_CACHE_PATH,
  DEFAULT_CBOE_CACHE_TTL_MINUTES,
  loadCboeVolatility,
  parseMarketVolatilitySnapshot,
} from './adapters/cboe.ts';
import {
  DEFAULT_CACHE_PATH,
  DEFAULT_CACHE_TTL_MINUTES,
  loadFeedEvents,
} from './adapters/feeds.ts';
import { loadLedger, saveLedgerAtomic, writeJsonAtomic } from './adapters/ledger.ts';
import {
  createWeComClient,
  parseWeComConfigFromEnv,
  WeComError,
} from './adapters/wecom.ts';
import {
  formatMorningBriefText,
  formatPreEventAlertText,
  formatStars,
} from './domain/formatter.ts';
import {
  DEFAULT_SCHEDULER_CONFIG,
  markDispatched,
  planPendingDispatches,
  pruneOldLedgerEntries,
} from './domain/scheduler.ts';
import { buildFeedSnapshot } from './domain/snapshot.ts';
import { formatBjtDateTime } from './domain/time.ts';
import {
  assertNever,
  isBjtDate,
  isBjtTime,
  isCurrencyCode,
  isUtcIsoString,
  toUtcIsoString,
  type DayBriefing,
  type DayRiskLevel,
  type EventCluster,
  type FeedSnapshot,
  type FeedSourceName,
  type InstrumentTag,
  type MacroEvent,
  type MarketVolatilitySnapshot,
  type PendingDispatch,
  type SchedulerConfig,
  type SessionNotice,
  type StarRating,
  type VolatilityMultiplier,
} from './domain/types.ts';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SNAPSHOT_PATH = 'public/snapshot.json';
const DEFAULT_LEDGER_PATH = '.state/delivery-ledger.json';

function writeStdout(line: string): void {
  process.stdout.write(`${line}\n`);
}

function writeStderr(line: string): void {
  process.stderr.write(`${line}\n`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStarRating(value: unknown): value is StarRating {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

function isInstrumentTag(value: unknown): value is InstrumentTag {
  return value === 'NQ' || value === 'ES' || value === 'GC';
}

function isFeedSourceName(value: unknown): value is FeedSourceName {
  return value === 'forexfactory' || value === 'tradingview';
}

function isDayRiskLevel(value: unknown): value is DayRiskLevel {
  return (
    value === 'calm' ||
    value === 'elevated' ||
    value === 'high' ||
    value === 'extreme' ||
    value === 'holiday_thin' ||
    value === 'holiday_closed'
  );
}

function parseInstrumentArray(raw: unknown): readonly InstrumentTag[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const tags: InstrumentTag[] = [];
  for (const item of raw) {
    if (!isInstrumentTag(item)) {
      return null;
    }
    tags.push(item);
  }
  return tags;
}

function parseStringArray(raw: unknown): readonly string[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const items: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      return null;
    }
    items.push(item);
  }
  return items;
}

function parseVolatilityMultiplier(raw: unknown): VolatilityMultiplier | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const avg = raw['avg'];
  const nq = raw['nq'];
  const es = raw['es'];
  const gc = raw['gc'];

  if (
    typeof avg !== 'number' ||
    !Number.isFinite(avg) ||
    typeof nq !== 'number' ||
    !Number.isFinite(nq) ||
    typeof es !== 'number' ||
    !Number.isFinite(es) ||
    typeof gc !== 'number' ||
    !Number.isFinite(gc)
  ) {
    return null;
  }

  return { avg, nq, es, gc };
}

function parseSessionNotice(raw: unknown): SessionNotice | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const kind = raw['kind'];
  const id = raw['id'];
  const dateBjt = raw['dateBjt'];
  const stars = raw['stars'];
  const titleZh = raw['titleZh'];
  const shortBadgeZh = raw['shortBadgeZh'];
  const nqEsScheduleZh = raw['nqEsScheduleZh'];
  const gcScheduleZh = raw['gcScheduleZh'];
  const liquidityNoteZh = raw['liquidityNoteZh'];
  const affectedInstruments = parseInstrumentArray(raw['affectedInstruments']);

  if (
    typeof id !== 'string' ||
    typeof dateBjt !== 'string' ||
    !isBjtDate(dateBjt) ||
    !isStarRating(stars) ||
    typeof titleZh !== 'string' ||
    typeof shortBadgeZh !== 'string' ||
    typeof nqEsScheduleZh !== 'string' ||
    typeof gcScheduleZh !== 'string' ||
    typeof liquidityNoteZh !== 'string' ||
    affectedInstruments === null
  ) {
    return null;
  }

  const base = {
    id,
    dateBjt,
    stars,
    titleZh,
    shortBadgeZh,
    nqEsScheduleZh,
    gcScheduleZh,
    liquidityNoteZh,
    affectedInstruments,
  };

  switch (kind) {
    case 'full_close':
      return { ...base, kind: 'full_close' };
    case 'early_close':
      return { ...base, kind: 'early_close' };
    case 'bond_close_thin':
      return { ...base, kind: 'bond_close_thin' };
    case 'eu_holiday_thin':
      return { ...base, kind: 'eu_holiday_thin' };
    case 'xmas_newyear_thin':
      return { ...base, kind: 'xmas_newyear_thin' };
    case 'pre_holiday_thin':
      return { ...base, kind: 'pre_holiday_thin' };
    case 'month_end_rebalance':
      return { ...base, kind: 'month_end_rebalance' };
    case 'china_holiday_gc_thin':
      return { ...base, kind: 'china_holiday_gc_thin' };
    case 'quadruple_witching':
      return { ...base, kind: 'quadruple_witching' };
    case 'dst_shift':
      return { ...base, kind: 'dst_shift' };
    default:
      return null;
  }
}

function parseMacroEvent(raw: unknown): MacroEvent | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const id = raw['id'];
  const utcIso = raw['utcIso'];
  const utcMs = raw['utcMs'];
  const dateBjt = raw['dateBjt'];
  const timeBjt = raw['timeBjt'];
  const currency = raw['currency'];
  const rawTitle = raw['rawTitle'];
  const titleZh = raw['titleZh'];
  const stars = raw['stars'];
  const instruments = parseInstrumentArray(raw['instruments']);
  const volatilityMultRaw = raw['volatilityMult'];
  const traderTipRaw = raw['traderTipZh'];
  const forecast = raw['forecast'];
  const previous = raw['previous'];
  const actual = raw['actual'];
  const source = raw['source'];

  let volatilityMult: VolatilityMultiplier | null = null;
  if (volatilityMultRaw !== null && volatilityMultRaw !== undefined) {
    volatilityMult = parseVolatilityMultiplier(volatilityMultRaw);
    if (volatilityMult === null) {
      return null;
    }
  }

  let traderTipZh: string | null = null;
  if (traderTipRaw !== null && traderTipRaw !== undefined) {
    if (typeof traderTipRaw !== 'string') {
      return null;
    }
    traderTipZh = traderTipRaw;
  }

  if (
    typeof id !== 'string' ||
    typeof utcIso !== 'string' ||
    !isUtcIsoString(utcIso) ||
    typeof utcMs !== 'number' ||
    !Number.isFinite(utcMs) ||
    typeof dateBjt !== 'string' ||
    !isBjtDate(dateBjt) ||
    typeof timeBjt !== 'string' ||
    !isBjtTime(timeBjt) ||
    typeof currency !== 'string' ||
    !isCurrencyCode(currency) ||
    typeof rawTitle !== 'string' ||
    typeof titleZh !== 'string' ||
    !isStarRating(stars) ||
    instruments === null ||
    (forecast !== null && typeof forecast !== 'string') ||
    (previous !== null && typeof previous !== 'string') ||
    (actual !== null && typeof actual !== 'string') ||
    !isFeedSourceName(source)
  ) {
    return null;
  }

  return {
    id,
    utcIso,
    utcMs,
    dateBjt,
    timeBjt,
    currency,
    rawTitle,
    titleZh,
    stars,
    instruments,
    volatilityMult,
    traderTipZh,
    forecast,
    previous,
    actual,
    source,
  };
}

function parseEventCluster(raw: unknown): EventCluster | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const id = raw['id'];
  const utcIso = raw['utcIso'];
  const utcMs = raw['utcMs'];
  const dateBjt = raw['dateBjt'];
  const timeBjt = raw['timeBjt'];
  const currency = raw['currency'];
  const maxStars = raw['maxStars'];
  const maxMultAvgRaw = raw['maxMultAvg'];
  const compactTitleZh = raw['compactTitleZh'];
  const instruments = parseInstrumentArray(raw['instruments']);
  const eventIds = parseStringArray(raw['eventIds']);

  let maxMultAvg: number | null = null;
  if (maxMultAvgRaw !== null && maxMultAvgRaw !== undefined) {
    if (typeof maxMultAvgRaw !== 'number' || !Number.isFinite(maxMultAvgRaw)) {
      return null;
    }
    maxMultAvg = maxMultAvgRaw;
  }

  if (
    typeof id !== 'string' ||
    typeof utcIso !== 'string' ||
    !isUtcIsoString(utcIso) ||
    typeof utcMs !== 'number' ||
    !Number.isFinite(utcMs) ||
    typeof dateBjt !== 'string' ||
    !isBjtDate(dateBjt) ||
    typeof timeBjt !== 'string' ||
    !isBjtTime(timeBjt) ||
    typeof currency !== 'string' ||
    !isCurrencyCode(currency) ||
    !isStarRating(maxStars) ||
    typeof compactTitleZh !== 'string' ||
    instruments === null ||
    eventIds === null
  ) {
    return null;
  }

  return {
    id,
    utcIso,
    utcMs,
    dateBjt,
    timeBjt,
    currency,
    maxStars,
    maxMultAvg,
    compactTitleZh,
    instruments,
    eventIds,
  };
}

function parseDayBriefing(raw: unknown): DayBriefing | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const dateBjt = raw['dateBjt'];
  const weekdayZh = raw['weekdayZh'];
  const isWeekend = raw['isWeekend'];
  const riskLevel = raw['riskLevel'];
  const riskBadgeZh = raw['riskBadgeZh'];
  const maxStars = raw['maxStars'];
  const sessionStatusZh = raw['sessionStatusZh'];
  const noticesRaw = raw['notices'];
  const clustersRaw = raw['clusters'];
  const eventsRaw = raw['events'];

  if (
    typeof dateBjt !== 'string' ||
    !isBjtDate(dateBjt) ||
    typeof weekdayZh !== 'string' ||
    typeof isWeekend !== 'boolean' ||
    !isDayRiskLevel(riskLevel) ||
    typeof riskBadgeZh !== 'string' ||
    (maxStars !== 0 && !isStarRating(maxStars)) ||
    typeof sessionStatusZh !== 'string' ||
    !Array.isArray(noticesRaw) ||
    !Array.isArray(clustersRaw) ||
    !Array.isArray(eventsRaw)
  ) {
    return null;
  }

  const notices: SessionNotice[] = [];
  for (const item of noticesRaw) {
    const parsed = parseSessionNotice(item);
    if (parsed === null) {
      return null;
    }
    notices.push(parsed);
  }

  const clusters: EventCluster[] = [];
  for (const item of clustersRaw) {
    const parsed = parseEventCluster(item);
    if (parsed === null) {
      return null;
    }
    clusters.push(parsed);
  }

  const events: MacroEvent[] = [];
  for (const item of eventsRaw) {
    const parsed = parseMacroEvent(item);
    if (parsed === null) {
      return null;
    }
    events.push(parsed);
  }

  return {
    dateBjt,
    weekdayZh,
    isWeekend,
    riskLevel,
    riskBadgeZh,
    maxStars,
    sessionStatusZh,
    notices,
    clusters,
    events,
  };
}

function parseFeedSnapshot(raw: unknown): FeedSnapshot | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (raw['schemaVersion'] !== 1 || raw['timezone'] !== 'Asia/Shanghai') {
    return null;
  }
  const generatedAtUtc = raw['generatedAtUtc'];
  const generatedAtBjt = raw['generatedAtBjt'];
  const focusInstruments = parseInstrumentArray(raw['focusInstruments']);
  const sourcesRaw = raw['sources'];
  const marketVolatilityRaw = raw['marketVolatility'];
  const daysRaw = raw['days'];
  const noticesRaw = raw['upcomingNotices'];

  let marketVolatility: MarketVolatilitySnapshot | null = null;
  if (marketVolatilityRaw !== null && marketVolatilityRaw !== undefined) {
    marketVolatility = parseMarketVolatilitySnapshot(marketVolatilityRaw);
    if (marketVolatility === null) {
      return null;
    }
  }

  if (
    typeof generatedAtUtc !== 'string' ||
    !isUtcIsoString(generatedAtUtc) ||
    typeof generatedAtBjt !== 'string' ||
    focusInstruments === null ||
    !isPlainObject(sourcesRaw) ||
    !Array.isArray(daysRaw) ||
    !Array.isArray(noticesRaw)
  ) {
    return null;
  }

  const primary = sourcesRaw['primary'];
  const secondary = sourcesRaw['secondary'];
  const fetchedAtUtc = sourcesRaw['fetchedAtUtc'];
  const warnings = parseStringArray(sourcesRaw['warnings']);

  if (
    !isFeedSourceName(primary) ||
    (secondary !== null && !isFeedSourceName(secondary)) ||
    typeof fetchedAtUtc !== 'string' ||
    !isUtcIsoString(fetchedAtUtc) ||
    warnings === null
  ) {
    return null;
  }

  const days: DayBriefing[] = [];
  for (const item of daysRaw) {
    const parsed = parseDayBriefing(item);
    if (parsed === null) {
      return null;
    }
    days.push(parsed);
  }

  const upcomingNotices: SessionNotice[] = [];
  for (const item of noticesRaw) {
    const parsed = parseSessionNotice(item);
    if (parsed === null) {
      return null;
    }
    upcomingNotices.push(parsed);
  }

  return {
    schemaVersion: 1,
    generatedAtUtc,
    generatedAtBjt,
    timezone: 'Asia/Shanghai',
    focusInstruments,
    sources: {
      primary,
      secondary,
      fetchedAtUtc,
      warnings,
    },
    marketVolatility,
    days,
    upcomingNotices,
  };
}

async function loadDotEnvIfPresent(): Promise<void> {
  const candidates = [resolve(process.cwd(), '.env'), resolve(PROJECT_ROOT, '.env')];
  const visited = new Set<string>();

  for (const filePath of candidates) {
    if (visited.has(filePath)) {
      continue;
    }
    visited.add(filePath);

    let text: string;
    try {
      text = await readFile(filePath, 'utf8');
    } catch {
      continue;
    }

    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.length === 0 || line.startsWith('#')) {
        continue;
      }
      const eqIndex = line.indexOf('=');
      if (eqIndex <= 0) {
        continue;
      }
      const key = line.slice(0, eqIndex).trim();
      if (key.length === 0 || Object.hasOwn(process.env, key)) {
        continue;
      }
      let value = line.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
        (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
    return;
  }
}

interface ParsedFlags {
  readonly values: Readonly<Record<string, string>>;
  readonly booleans: ReadonlySet<string>;
}

function parseFlags(args: readonly string[]): ParsedFlags {
  const values: Record<string, string> = {};
  const booleans = new Set<string>();

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === undefined || !token.startsWith('--')) {
      continue;
    }
    const name = token.slice(2);
    const eqIndex = name.indexOf('=');
    if (eqIndex > 0) {
      values[name.slice(0, eqIndex)] = name.slice(eqIndex + 1);
      continue;
    }
    const next = args[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      values[name] = next;
      i += 1;
    } else {
      booleans.add(name);
    }
  }

  return { values, booleans };
}

function parseNowMs(nowArg: string | undefined): number {
  if (nowArg === undefined) {
    return Date.now();
  }
  const parsed = Date.parse(nowArg);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid --now ISO timestamp: ${nowArg}`);
  }
  return parsed;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function parseMinStars(raw: string | undefined): StarRating {
  if (raw === undefined || raw.trim().length === 0) {
    return DEFAULT_SCHEDULER_CONFIG.minPreAlertStars;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (isStarRating(parsed)) {
    return parsed;
  }
  throw new Error(`Invalid star rating (expected 1..5): ${raw}`);
}

async function readSnapshotSafe(snapshotPath: string): Promise<FeedSnapshot | null> {
  try {
    const text = await readFile(snapshotPath, 'utf8');
    const json: unknown = JSON.parse(text);
    return parseFeedSnapshot(json);
  } catch {
    return null;
  }
}

function formatDispatchBody(dispatch: PendingDispatch): string {
  switch (dispatch.kind) {
    case 'morning_brief':
      return formatMorningBriefText(
        dispatch.briefing,
        dispatch.upcomingNotices,
        dispatch.marketVolatility,
      );
    case 'pre_event_60m':
      return formatPreEventAlertText(dispatch);
    default:
      return assertNever(dispatch);
  }
}

async function runBuildSnapshot(args: readonly string[]): Promise<void> {
  const flags = parseFlags(args);
  const nowMs = parseNowMs(flags.values['now']);
  const outPath = resolve(
    flags.values['out'] ?? process.env['SNAPSHOT_PATH'] ?? DEFAULT_SNAPSHOT_PATH,
  );
  const cachePath = resolve(flags.values['cache'] ?? DEFAULT_CACHE_PATH);
  const cboeCachePath = resolve(flags.values['cboe-cache'] ?? DEFAULT_CBOE_CACHE_PATH);
  const cacheTtlMinutes = parsePositiveInt(
    process.env['SNAPSHOT_CACHE_TTL_MINUTES'],
    DEFAULT_CACHE_TTL_MINUTES,
  );
  const cboeCacheTtlMinutes = parsePositiveInt(
    process.env['CBOE_CACHE_TTL_MINUTES'],
    DEFAULT_CBOE_CACHE_TTL_MINUTES,
  );
  const forceRefresh = flags.booleans.has('force');
  const fixtureArg = flags.values['fixture'];
  const shouldFetchCboe = fixtureArg === undefined || flags.booleans.has('fetch-cboe');

  const [loaded, cboeResult] = await Promise.all([
    loadFeedEvents({
      nowMs,
      cachePath,
      cacheTtlMinutes,
      forceRefresh,
      ...(fixtureArg !== undefined ? { fixturePath: resolve(fixtureArg) } : {}),
    }),
    shouldFetchCboe
      ? loadCboeVolatility({
          nowMs,
          cachePath: cboeCachePath,
          cacheTtlMinutes: cboeCacheTtlMinutes,
          forceRefresh,
        })
      : Promise.resolve({ volatility: null, fromCache: false, warning: null }),
  ]);

  const sources =
    cboeResult.warning !== null
      ? { ...loaded.sources, warnings: [...loaded.sources.warnings, cboeResult.warning] }
      : loaded.sources;

  const snapshot = buildFeedSnapshot({
    nowMs,
    rawEvents: loaded.events,
    sources,
    marketVolatility: cboeResult.volatility,
  });

  await writeJsonAtomic(outPath, snapshot);

  const eventCount = snapshot.days.reduce((sum, day) => sum + day.events.length, 0);
  const cboeTag =
    snapshot.marketVolatility !== null ? snapshot.marketVolatility.asOfDate : 'none';
  writeStdout(
    `[build-snapshot] Wrote ${outPath} | BJT=${snapshot.generatedAtBjt} | days=${String(snapshot.days.length)} | events=${String(eventCount)} | upcomingNotices=${String(snapshot.upcomingNotices.length)} | cboe=${cboeTag} | fromCache=${String(loaded.fromCache)}`,
  );
  for (const warning of snapshot.sources.warnings) {
    writeStderr(`[build-snapshot] warning: ${warning}`);
  }
}

async function runTick(args: readonly string[]): Promise<void> {
  const flags = parseFlags(args);
  const dryRun = flags.booleans.has('dry-run');
  const explicitNow = flags.values['now'];
  const nowMs = parseNowMs(explicitNow);
  const snapshotPath = resolve(
    flags.values['snapshot'] ?? process.env['SNAPSHOT_PATH'] ?? DEFAULT_SNAPSHOT_PATH,
  );
  const ledgerPath = resolve(
    flags.values['ledger'] ?? process.env['LEDGER_PATH'] ?? DEFAULT_LEDGER_PATH,
  );
  const cachePath = resolve(flags.values['cache'] ?? DEFAULT_CACHE_PATH);
  const cboeCachePath = resolve(flags.values['cboe-cache'] ?? DEFAULT_CBOE_CACHE_PATH);
  const cacheTtlMinutes = parsePositiveInt(
    process.env['SNAPSHOT_CACHE_TTL_MINUTES'],
    DEFAULT_CACHE_TTL_MINUTES,
  );
  const cboeCacheTtlMinutes = parsePositiveInt(
    process.env['CBOE_CACHE_TTL_MINUTES'],
    DEFAULT_CBOE_CACHE_TTL_MINUTES,
  );
  const minPreAlertStars = parseMinStars(
    flags.values['min-stars'] ?? process.env['MIN_PRE_ALERT_STARS'],
  );

  let snapshot = await readSnapshotSafe(snapshotPath);
  const needsRefresh =
    snapshot === null ||
    (explicitNow === undefined &&
      nowMs - Date.parse(snapshot.generatedAtUtc) >= cacheTtlMinutes * 60_000);

  if (needsRefresh) {
    try {
      const [loaded, cboeResult] = await Promise.all([
        loadFeedEvents({
          nowMs,
          cachePath,
          cacheTtlMinutes,
        }),
        loadCboeVolatility({
          nowMs,
          cachePath: cboeCachePath,
          cacheTtlMinutes: cboeCacheTtlMinutes,
        }),
      ]);
      const sources =
        cboeResult.warning !== null
          ? { ...loaded.sources, warnings: [...loaded.sources.warnings, cboeResult.warning] }
          : loaded.sources;
      snapshot = buildFeedSnapshot({
        nowMs,
        rawEvents: loaded.events,
        sources,
        marketVolatility: cboeResult.volatility,
      });
      await writeJsonAtomic(snapshotPath, snapshot);
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      if (snapshot === null) {
        throw new Error(`Unable to build initial snapshot at ${snapshotPath}: ${detail}`);
      }
      writeStderr(`[tick] warning: snapshot refresh failed, continuing with existing snapshot (${detail})`);
    }
  }

  if (snapshot === null) {
    throw new Error(`Snapshot unavailable at ${snapshotPath}`);
  }

  let ledger = await loadLedger(ledgerPath);
  const config: SchedulerConfig = {
    ...DEFAULT_SCHEDULER_CONFIG,
    minPreAlertStars,
  };

  const dispatches = planPendingDispatches({
    nowMs,
    snapshot,
    ledger,
    config,
  });

  if (dispatches.length === 0) {
    writeStdout(`[tick] No pending dispatches at ${formatBjtDateTime(nowMs)} BJT.`);
    return;
  }

  if (dryRun) {
    for (const dispatch of dispatches) {
      const body = formatDispatchBody(dispatch);
      writeStdout(
        `=== [DRY-RUN] kind=${dispatch.kind} key=${dispatch.alertKey} at=${formatBjtDateTime(nowMs)} BJT ===`,
      );
      writeStdout(body);
      writeStdout('=== [END DRY-RUN] ===');
    }
    return;
  }

  const parsedConfig = parseWeComConfigFromEnv(process.env);
  if (!parsedConfig.ok) {
    throw new Error(parsedConfig.error);
  }
  const client = createWeComClient(parsedConfig.config);

  for (const dispatch of dispatches) {
    const body = formatDispatchBody(dispatch);
    const result = await client.sendText(body);
    ledger = markDispatched(ledger, dispatch.alertKey, toUtcIsoString(nowMs));
    ledger = pruneOldLedgerEntries(ledger, nowMs, 14);
    await saveLedgerAtomic(ledgerPath, ledger);
    writeStdout(
      `[tick] Sent kind=${dispatch.kind} key=${dispatch.alertKey} msgid=${result.msgid ?? 'none'}`,
    );
  }
}

async function runPreview(args: readonly string[]): Promise<void> {
  const flags = parseFlags(args);
  const nowMs = parseNowMs(flags.values['now']);
  const daysLimit = parsePositiveInt(flags.values['days'], 7);
  const snapshotPath = resolve(
    flags.values['snapshot'] ?? process.env['SNAPSHOT_PATH'] ?? DEFAULT_SNAPSHOT_PATH,
  );

  let snapshot = await readSnapshotSafe(snapshotPath);
  if (snapshot === null) {
    const [loaded, cboeResult] = await Promise.all([
      loadFeedEvents({ nowMs }),
      loadCboeVolatility({ nowMs }),
    ]);
    const sources =
      cboeResult.warning !== null
        ? { ...loaded.sources, warnings: [...loaded.sources.warnings, cboeResult.warning] }
        : loaded.sources;
    snapshot = buildFeedSnapshot({
      nowMs,
      rawEvents: loaded.events,
      sources,
      marketVolatility: cboeResult.volatility,
    });
    await writeJsonAtomic(snapshotPath, snapshot);
  }

  writeStdout(
    `【NQ/ES/GC 宏观雷达预览】 生成时间：${snapshot.generatedAtBjt} BJT（数据源：${snapshot.sources.primary}${snapshot.sources.secondary !== null ? ` + ${snapshot.sources.secondary}` : ''}）`,
  );
  if (snapshot.marketVolatility !== null) {
    writeStdout(
      `市场恐慌温度计（CBOE ${snapshot.marketVolatility.asOfDate}）：${snapshot.marketVolatility.summaryZh}`,
    );
  }
  writeStdout('');

  for (const day of snapshot.days.slice(0, daysLimit)) {
    writeStdout(`${day.dateBjt} ${day.weekdayZh} [${day.riskBadgeZh}] | ${day.sessionStatusZh}`);
    for (const notice of day.notices) {
      writeStdout(`  [盘面提示] ${notice.titleZh} -> NQ/ES: ${notice.nqEsScheduleZh} | GC: ${notice.gcScheduleZh}`);
    }
    if (day.events.length === 0) {
      writeStdout('  (无 3★ 及以上重点数据)');
    } else {
      for (const ev of day.events) {
        const mult =
          ev.volatilityMult !== null ? ` | 实测 ${ev.volatilityMult.avg.toFixed(1)}×` : '';
        const exp =
          ev.forecast !== null || ev.previous !== null
            ? ` (预期: ${ev.forecast ?? '—'} | 前值: ${ev.previous ?? '—'})`
            : '';
        writeStdout(
          `  ${ev.timeBjt} ${formatStars(ev.stars)} ${ev.titleZh} [${ev.instruments.join('/')}]${mult}${exp}`,
        );
      }
    }
  }

  if (snapshot.upcomingNotices.length > 0) {
    writeStdout('');
    writeStdout('■ 未来 30 天停盘/换月/夏冬令时预告');
    for (const notice of snapshot.upcomingNotices) {
      const heading = notice.titleZh.includes(notice.shortBadgeZh)
        ? notice.titleZh
        : `${notice.titleZh}（${notice.shortBadgeZh}）`;
      writeStdout(`- ${notice.dateBjt} ${heading}`);
    }
  }
}

async function runTestWeCom(): Promise<void> {
  const parsed = parseWeComConfigFromEnv(process.env);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  const client = createWeComClient(parsed.config);
  const nowBjt = formatBjtDateTime(Date.now());
  const ping = [
    '【NQ/ES/GC 宏观雷达连通性测试】',
    `发送时间：${nowBjt} BJT`,
    '当前企业微信自建应用 text 推送通道连接正常，可在个人微信「微信插件」中接收晨报与 T-60 分钟数据预警。',
  ].join('\n');

  const result = await client.sendText(ping);
  writeStdout(
    `[test-wecom] Success! msgid=${result.msgid ?? 'none'} toUser=${parsed.config.toUser}`,
  );
}

function printUsage(): void {
  writeStdout(
    [
      'Usage: node src/cli.ts <command> [options]',
      '',
      'Commands:',
      '  build-snapshot [--out public/snapshot.json] [--force] [--fixture <ff.json>] [--fetch-cboe] [--now <ISO>]',
      '  tick [--dry-run] [--now <ISO>] [--snapshot <path>] [--ledger <path>] [--min-stars <3|4|5>]',
      '  preview [--days 7] [--snapshot <path>] [--now <ISO>]',
      '  test-wecom',
    ].join('\n'),
  );
}

async function main(): Promise<void> {
  await loadDotEnvIfPresent();
  const [command, ...rest] = process.argv.slice(2);

  switch (command) {
    case 'build-snapshot':
      await runBuildSnapshot(rest);
      return;
    case 'tick':
      await runTick(rest);
      return;
    case 'preview':
      await runPreview(rest);
      return;
    case 'test-wecom':
      await runTestWeCom();
      return;
    case '--help':
    case '-h':
    case undefined:
      printUsage();
      return;
    default:
      writeStderr(`Unknown command: ${command}`);
      printUsage();
      process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  if (error instanceof WeComError) {
    writeStderr(`[WeComError:${error.kind} code=${String(error.code)}] ${error.message}`);
  } else if (error instanceof Error) {
    writeStderr(`[Error] ${error.message}`);
  } else {
    writeStderr(`[Error] ${String(error)}`);
  }
  process.exitCode = 1;
});

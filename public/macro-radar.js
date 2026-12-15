// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-gray; icon-glyph: broadcast-tower;
//
// Macro Radar (NQ / ES / GC) - Day-0 Scriptable iOS Widget Bridge
// Consumes the exact FeedSnapshot (schemaVersion: 1) JSON produced by this repo.
//
// Quick Setup (2 minutes on iPhone):
// 1. Install the free "Scriptable" app from the App Store.
// 2. Create a new script, paste this file, and set DEFAULT_SNAPSHOT_URL below
//    (or pass your snapshot.json HTTPS URL in the widget's "Parameter" field).
//    Optional parameter format: "https://example.github.io/repo/snapshot.json|4"
//    where "|4" sets minimum star rating (3, 4, or 5).
// 3. Add a Scriptable Lock Screen or Home Screen widget and pick this script.

const DEFAULT_SNAPSHOT_URL = "https://yanghenu050108-spec.github.io/macro-radar-nq-es-gc/snapshot.json";
const WEB_DASHBOARD_URL = "https://yanghenu050108-spec.github.io/macro-radar-nq-es-gc/";
const DEFAULT_MIN_STARS = 3;
const REQUEST_TIMEOUT_SECONDS = 10;
const REFRESH_INTERVAL_MINUTES = 30;
const CACHE_FILENAME = "macro-radar-snapshot-v1.json";

const HEX = {
  bgTop: "#090B10",
  bgBottom: "#0E131D",
  cardBg: "#141923",
  textPrimary: "#FFFFFF",
  textSecondary: "#C2C9D6",
  textMuted: "#7E8799",
  dangerRed: "#F5454F",
  warningAmber: "#FAA62E",
  infoBlue: "#45A1FA",
  calmGreen: "#33D18C",
  nqBlue: "#59B8FF",
  esViolet: "#AB8CFA",
  gcGold: "#FAC73D"
};

function rgb(hex, alpha = 1) {
  return new Color(hex, alpha);
}

const PALETTE = {
  bgTop: rgb(HEX.bgTop),
  bgBottom: rgb(HEX.bgBottom),
  cardBg: rgb(HEX.cardBg),
  textPrimary: rgb(HEX.textPrimary),
  textSecondary: rgb(HEX.textSecondary),
  textMuted: rgb(HEX.textMuted),
  dangerRed: rgb(HEX.dangerRed),
  warningAmber: rgb(HEX.warningAmber),
  infoBlue: rgb(HEX.infoBlue),
  calmGreen: rgb(HEX.calmGreen),
  nqBlue: rgb(HEX.nqBlue),
  esViolet: rgb(HEX.esViolet),
  gcGold: rgb(HEX.gcGold)
};

const NOTICE_SEVERITY = {
  full_close: 10,
  early_close: 9,
  quadruple_witching: 8,
  dst_shift: 7,
  month_end_rebalance: 6,
  xmas_newyear_thin: 5,
  bond_close_thin: 4,
  pre_holiday_thin: 3,
  eu_holiday_thin: 2,
  china_holiday_gc_thin: 1
};

function parseWidgetConfig() {
  const raw = typeof args !== "undefined" && args.widgetParameter
    ? String(args.widgetParameter).trim()
    : "";
  let url = DEFAULT_SNAPSHOT_URL.trim();
  let minStars = DEFAULT_MIN_STARS;

  if (raw.length > 0) {
    const parts = raw.split("|").map((s) => s.trim());
    if (parts[0] && /^https?:\/\//i.test(parts[0])) {
      url = parts[0];
    } else if (/^[1-5]$/.test(parts[0])) {
      minStars = Number(parts[0]);
    }
    if (parts[1] && /^[1-5]$/.test(parts[1])) {
      minStars = Number(parts[1]);
    }
  }

  return { url, minStars };
}

function toBjtParts(date) {
  const shifted = new Date(date.getTime() + 8 * 3600 * 1000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  const hour = String(shifted.getUTCHours()).padStart(2, "0");
  const minute = String(shifted.getUTCMinutes()).padStart(2, "0");
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return {
    dateBjt: `${year}-${month}-${day}`,
    shortDate: `${month}/${day}`,
    timeBjt: `${hour}:${minute}`,
    weekdayZh: weekdays[shifted.getUTCDay()]
  };
}

function shortDateLabel(dateBjt) {
  const parts = String(dateBjt || "").split("-");
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : String(dateBjt || "");
}

function hexForStars(stars) {
  if (stars >= 5) return HEX.dangerRed;
  if (stars === 4) return HEX.warningAmber;
  if (stars === 3) return HEX.infoBlue;
  return HEX.calmGreen;
}

function colorForStars(stars) {
  return rgb(hexForStars(stars));
}

function hexForRiskLevel(riskLevel) {
  switch (riskLevel) {
    case "extreme":
    case "holiday_closed":
      return HEX.dangerRed;
    case "high":
    case "holiday_thin":
      return HEX.warningAmber;
    case "elevated":
      return HEX.infoBlue;
    default:
      return HEX.calmGreen;
  }
}

function hexForNoticeKind(kind) {
  switch (kind) {
    case "full_close":
      return HEX.dangerRed;
    case "early_close":
    case "quadruple_witching":
    case "month_end_rebalance":
      return HEX.warningAmber;
    case "china_holiday_gc_thin":
      return HEX.gcGold;
    case "xmas_newyear_thin":
    case "pre_holiday_thin":
    case "bond_close_thin":
    case "eu_holiday_thin":
    case "dst_shift":
    default:
      return HEX.infoBlue;
  }
}

function hexForMultiplier(value) {
  const num = Number(value);
  if (num >= 2.5) return HEX.dangerRed;
  if (num >= 1.6) return HEX.warningAmber;
  return HEX.infoBlue;
}

function formatMultiplier(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return "";
  return `${num.toFixed(1)}×`;
}

function getEventMultiplierAvg(ev) {
  if (!ev || !ev.volatilityMult || typeof ev.volatilityMult !== "object") return null;
  const avg = Number(ev.volatilityMult.avg);
  return Number.isFinite(avg) && avg > 0 ? avg : null;
}

function getClusterMultiplierAvg(cluster) {
  if (!cluster || cluster.maxMultAvg == null) return null;
  const avg = Number(cluster.maxMultAvg);
  return Number.isFinite(avg) && avg > 0 ? avg : null;
}

function buildCboeStripText(marketVolatility) {
  if (!marketVolatility || typeof marketVolatility !== "object") return "";
  const order = [
    ["VXN", marketVolatility.vxn],
    ["VIX", marketVolatility.vix],
    ["GVZ", marketVolatility.gvz]
  ];
  const parts = [];
  for (const [fallbackSym, reading] of order) {
    if (!reading || typeof reading !== "object") continue;
    const close = Number(reading.close);
    if (!Number.isFinite(close)) continue;
    const sym = typeof reading.symbol === "string" && reading.symbol ? reading.symbol : fallbackSym;
    parts.push(`${sym} ${close.toFixed(1)}`);
  }
  return parts.join(" · ");
}

function colorForInstrument(tag) {
  if (tag === "NQ") return PALETTE.nqBlue;
  if (tag === "ES") return PALETTE.esViolet;
  if (tag === "GC") return PALETTE.gcGold;
  return PALETTE.textSecondary;
}

function starsFilled(stars) {
  const clamped = Math.max(0, Math.min(5, Number(stars) || 0));
  return clamped > 0 ? "★".repeat(clamped) : "—";
}

function starsNumeric(stars) {
  const clamped = Math.max(0, Math.min(5, Number(stars) || 0));
  return clamped > 0 ? `${clamped}★` : "平稳";
}

function isDisruptionNotice(notice) {
  return Boolean(notice && (notice.kind === "full_close" || notice.kind === "early_close"));
}

function getPrimaryNotice(day) {
  if (!day || !Array.isArray(day.notices) || day.notices.length === 0) return null;
  return [...day.notices].sort((a, b) => {
    const rankDiff = (NOTICE_SEVERITY[b.kind] || 0) - (NOTICE_SEVERITY[a.kind] || 0);
    if (rankDiff !== 0) return rankDiff;
    return (b.stars || 0) - (a.stars || 0);
  })[0];
}

function getActiveBriefing(snapshot, now) {
  const days = Array.isArray(snapshot.days) ? snapshot.days : [];
  const { dateBjt: todayKey } = toBjtParts(now);
  const exact = days.find((d) => d.dateBjt === todayKey);
  if (exact) return exact;
  const sorted = [...days].sort((a, b) => String(a.dateBjt).localeCompare(String(b.dateBjt)));
  return sorted.find((d) => d.dateBjt >= todayKey) || sorted[sorted.length - 1] || null;
}

function getUpcomingNotices(snapshot, now) {
  const { dateBjt: todayKey } = toBjtParts(now);
  const seen = new Set();
  const merged = [
    ...(Array.isArray(snapshot.upcomingNotices) ? snapshot.upcomingNotices : []),
    ...(Array.isArray(snapshot.days) ? snapshot.days.flatMap((d) => d.notices || []) : [])
  ];
  return merged
    .filter((n) => n && n.dateBjt >= todayKey)
    .filter((n) => {
      if (seen.has(n.id)) return false;
      seen.add(n.id);
      return true;
    })
    .sort((a, b) => {
      const dateCmp = String(a.dateBjt).localeCompare(String(b.dateBjt));
      if (dateCmp !== 0) return dateCmp;
      return (NOTICE_SEVERITY[b.kind] || 0) - (NOTICE_SEVERITY[a.kind] || 0);
    });
}

function getPrioritizedClusters(day, nowMs, minStars, limit) {
  if (!day || !Array.isArray(day.clusters)) return [];
  const sorted = [...day.clusters].sort((a, b) => a.utcMs - b.utcMs);
  const filtered = sorted.filter((c) => c.maxStars >= minStars);
  const pool = filtered.length > 0 ? filtered : sorted;
  const upcoming = pool.filter((c) => c.utcMs > nowMs);
  if (upcoming.length > 0) return upcoming.slice(0, limit);
  return pool.slice(-limit);
}

function getPrioritizedEvents(day, nowMs, minStars, limit) {
  if (!day || !Array.isArray(day.events)) return [];
  const sorted = [...day.events].sort((a, b) => (a.utcMs - b.utcMs) || (b.stars - a.stars));
  const filtered = sorted.filter((e) => e.stars >= minStars);
  const pool = filtered.length > 0 ? filtered : sorted;
  const upcoming = pool.filter((e) => e.utcMs > nowMs);
  if (upcoming.length >= limit) return upcoming.slice(0, limit);
  if (upcoming.length > 0) {
    const passed = pool.filter((e) => e.utcMs <= nowMs);
    return [...passed.slice(-(limit - upcoming.length)), ...upcoming];
  }
  return pool.slice(-limit);
}

function getNextUpcomingCluster(snapshot, nowMs, minStars) {
  const days = Array.isArray(snapshot.days) ? snapshot.days : [];
  const all = days
    .flatMap((d) => Array.isArray(d.clusters) ? d.clusters : [])
    .filter((c) => c.utcMs > nowMs)
    .sort((a, b) => a.utcMs - b.utcMs);
  return all.find((c) => c.maxStars >= minStars) || all[0] || null;
}

function formatCountdown(targetMs, nowMs) {
  const deltaSec = Math.floor((targetMs - nowMs) / 1000);
  if (deltaSec <= 0) return "已公布";
  if (deltaSec < 60) return "不足1分";
  const totalMin = Math.round(deltaSec / 60);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const minutes = totalMin % 60;
  if (days > 0) return hours > 0 ? `${days}天${hours}时` : `${days}天`;
  if (hours > 0) return minutes > 0 ? `${hours}时${minutes}分` : `${hours}小时`;
  return `${minutes}分钟`;
}

function formatCompactMetric(ev) {
  if (ev.actual) return `实${ev.actual}`;
  if (ev.forecast) return `预${ev.forecast}`;
  if (ev.previous) return `前${ev.previous}`;
  return "";
}

function buildDemoSnapshot(now) {
  const today = toBjtParts(now);
  const makeBjtMs = (dayOffset, hour, minute) => {
    const base = new Date(now.getTime() + 8 * 3600 * 1000);
    const utcMs = Date.UTC(
      base.getUTCFullYear(),
      base.getUTCMonth(),
      base.getUTCDate() + dayOffset,
      hour - 8,
      minute,
      0
    );
    return utcMs;
  };

  const cpiMs = makeBjtMs(0, 20, 30);
  const uomMs = makeBjtMs(0, 22, 0);
  const holidayDate = toBjtParts(new Date(makeBjtMs(5, 12, 0))).dateBjt;

  const sampleNotice = {
    id: `demo-notice-${holidayDate}`,
    kind: "early_close",
    dateBjt: holidayDate,
    stars: 4,
    titleZh: "美国公众假期（CME提前休市）",
    shortBadgeZh: "CME提前休市",
    nqEsScheduleZh: "次日 01:00 北京时间提前休市",
    gcScheduleZh: "次日 02:30 北京时间提前休市",
    liquidityNoteZh: "美股休市导致流动性偏薄，注意滑点。",
    affectedInstruments: ["NQ", "ES", "GC"]
  };

  return {
    schemaVersion: 1,
    generatedAtUtc: now.toISOString(),
    generatedAtBjt: `${today.dateBjt} ${today.timeBjt} BJT`,
    timezone: "Asia/Shanghai",
    focusInstruments: ["NQ", "ES", "GC"],
    sources: {
      primary: "forexfactory",
      secondary: "tradingview",
      fetchedAtUtc: now.toISOString(),
      warnings: ["未配置 snapshot.json 地址，当前展示示例数据"]
    },
    marketVolatility: {
      asOfDate: today.dateBjt,
      vix: {
        symbol: "VIX",
        close: 24.6,
        changePct: 6.5,
        percentile1y: 86,
        tradeDate: today.dateBjt
      },
      vix9d: {
        symbol: "VIX9D",
        close: 26.2,
        changePct: 9.8,
        percentile1y: 91,
        tradeDate: today.dateBjt
      },
      vxn: {
        symbol: "VXN",
        close: 31.7,
        changePct: 7.4,
        percentile1y: 89,
        tradeDate: today.dateBjt
      },
      gvz: {
        symbol: "GVZ",
        close: 30.6,
        changePct: 3.2,
        percentile1y: 94,
        tradeDate: today.dateBjt
      },
      isTermStructureInverted: true,
      inversionSpread: 1.6,
      summaryZh: "短端波动率倒挂（VIX9D 高于 VIX +1.6），事件前注意收窄杠杆与防范滑点。"
    },
    days: [
      {
        dateBjt: today.dateBjt,
        weekdayZh: today.weekdayZh,
        isWeekend: false,
        riskLevel: "extreme",
        riskBadgeZh: "5★ 示例模式",
        maxStars: 5,
        sessionStatusZh: "请配置 snapshot.json URL 以同步实盘",
        notices: [],
        clusters: [
          {
            id: "demo-cluster-cpi",
            utcIso: new Date(cpiMs).toISOString(),
            utcMs: cpiMs,
            dateBjt: today.dateBjt,
            timeBjt: "20:30",
            currency: "USD",
            maxStars: 5,
            maxMultAvg: 3.5,
            compactTitleZh: "美国CPI/核心CPI",
            instruments: ["NQ", "ES", "GC"],
            eventIds: ["demo-cpi"]
          },
          {
            id: "demo-cluster-uom",
            utcIso: new Date(uomMs).toISOString(),
            utcMs: uomMs,
            dateBjt: today.dateBjt,
            timeBjt: "22:00",
            currency: "USD",
            maxStars: 3,
            maxMultAvg: 1.3,
            compactTitleZh: "密歇根消费者信心",
            instruments: ["NQ", "ES"],
            eventIds: ["demo-uom"]
          }
        ],
        events: [
          {
            id: "demo-cpi",
            utcIso: new Date(cpiMs).toISOString(),
            utcMs: cpiMs,
            dateBjt: today.dateBjt,
            timeBjt: "20:30",
            currency: "USD",
            rawTitle: "CPI y/y",
            titleZh: "美国CPI年率",
            stars: 5,
            instruments: ["NQ", "ES", "GC"],
            volatilityMult: { avg: 3.5, nq: 3.8, es: 3.6, gc: 3.1 },
            traderTipZh: "公布首 1–3 分钟极易双边扫损，核心月率超预期 0.1% 即触发剧烈重定价。",
            forecast: "2.7%",
            previous: "2.8%",
            actual: null,
            source: "forexfactory"
          },
          {
            id: "demo-uom",
            utcIso: new Date(uomMs).toISOString(),
            utcMs: uomMs,
            dateBjt: today.dateBjt,
            timeBjt: "22:00",
            currency: "USD",
            rawTitle: "Prelim UoM Consumer Sentiment",
            titleZh: "密歇根消费者信心初值",
            stars: 3,
            instruments: ["NQ", "ES"],
            volatilityMult: { avg: 1.3, nq: 1.4, es: 1.3, gc: 1.2 },
            traderTipZh: "同步看 1 年与 5 年通胀预期分项，意外抬升常压制纳指。",
            forecast: "68.5",
            previous: "67.9",
            actual: null,
            source: "forexfactory"
          }
        ]
      }
    ],
    upcomingNotices: [sampleNotice]
  };
}

function isValidSnapshot(obj) {
  return Boolean(obj && obj.schemaVersion === 1 && Array.isArray(obj.days));
}

async function loadSnapshot(url, now) {
  const fm = FileManager.local();
  const cachePath = fm.joinPath(fm.cacheDirectory(), CACHE_FILENAME);

  if (url) {
    try {
      const req = new Request(url);
      req.timeoutInterval = REQUEST_TIMEOUT_SECONDS;
      req.headers = {
        Accept: "application/json",
        "Cache-Control": "no-cache"
      };
      const rawText = await req.loadString();
      const parsed = JSON.parse(rawText);
      if (isValidSnapshot(parsed)) {
        fm.writeString(cachePath, rawText);
        return { snapshot: parsed, mode: "live" };
      }
    } catch (_err) {
      // Fall back to cached snapshot below.
    }
  }

  if (fm.fileExists(cachePath)) {
    try {
      const cached = JSON.parse(fm.readString(cachePath));
      if (isValidSnapshot(cached)) {
        return { snapshot: cached, mode: "cache" };
      }
    } catch (_err) {
      // Ignore corrupt cache and fall back to demo snapshot.
    }
  }

  return { snapshot: buildDemoSnapshot(now), mode: "demo" };
}

function applyDarkOledBackground(widget) {
  const gradient = new LinearGradient();
  gradient.locations = [0, 1];
  gradient.colors = [PALETTE.bgTop, PALETTE.bgBottom];
  gradient.startPoint = new Point(0, 0);
  gradient.endPoint = new Point(1, 1);
  widget.backgroundGradient = gradient;
}

function getHeaderTag(day) {
  const notice = getPrimaryNotice(day);
  if (notice && isDisruptionNotice(notice)) {
    return notice.kind === "full_close" ? "停盘" : "早收";
  }
  return day && day.maxStars > 0 ? `${day.maxStars}★` : "平稳";
}

function getCircularBadge(day) {
  const notice = getPrimaryNotice(day);
  const maxStars = day && Number(day.maxStars) > 0 ? Number(day.maxStars) : 0;
  if (notice) {
    switch (notice.kind) {
      case "full_close": return "休市";
      case "early_close": return "早收";
      case "quadruple_witching": return "四巫";
      case "dst_shift": return "调时";
      case "month_end_rebalance":
        return maxStars >= 4 ? `${maxStars}★` : "调仓";
      case "xmas_newyear_thin":
      case "pre_holiday_thin":
      case "bond_close_thin":
      case "eu_holiday_thin":
      case "china_holiday_gc_thin":
        return maxStars >= 3 ? `${maxStars}★` : "清淡";
      default:
        break;
    }
  }
  return maxStars > 0 ? `${maxStars}★` : "平稳";
}

// MARK: - Lock Screen Views

function renderAccessoryInline(widget, snapshot, day, now, minStars) {
  const notice = getPrimaryNotice(day);
  let line = "";
  if (notice && isDisruptionNotice(notice)) {
    line = `⚠ ${notice.titleZh} · ${notice.shortBadgeZh}`;
  } else {
    const next = getNextUpcomingCluster(snapshot, now.getTime(), minStars);
    if (next) {
      const { dateBjt: todayKey } = toBjtParts(now);
      const prefix = next.dateBjt === todayKey
        ? next.timeBjt
        : `${shortDateLabel(next.dateBjt)} ${next.timeBjt}`;
      line = `${prefix} ${next.compactTitleZh} ${starsFilled(next.maxStars)}`;
    } else {
      line = day ? day.sessionStatusZh : "今日平稳 · NQ/ES/GC正常";
    }
  }
  const text = widget.addText(line);
  text.font = Font.semiboldSystemFont(12);
  text.lineLimit = 1;
}

function renderAccessoryCircular(widget, day, now, minStars) {
  const badge = getCircularBadge(day);
  const clusters = day && Array.isArray(day.clusters)
    ? day.clusters.filter((c) => c.maxStars >= minStars && c.utcMs > now.getTime())
    : [];
  const notice = getPrimaryNotice(day);

  widget.setPadding(4, 4, 4, 4);
  const stack = widget.addStack();
  stack.layoutVertically();
  stack.centerAlignContent();

  const main = stack.addText(badge);
  main.font = Font.boldRoundedSystemFont(badge.length > 2 ? 13 : 16);
  main.centerAlignText();
  main.minimumScaleFactor = 0.75;
  main.lineLimit = 1;

  const sub = stack.addText(isDisruptionNotice(notice) ? "CME" : `${clusters.length}项`);
  sub.font = Font.semiboldMonospacedSystemFont(9);
  sub.textOpacity = 0.8;
  sub.centerAlignText();
}

function renderAccessoryRectangular(widget, day, now, minStars) {
  widget.setPadding(2, 2, 2, 2);
  const notice = getPrimaryNotice(day);
  const clusters = getPrioritizedClusters(day, now.getTime(), minStars, 2);

  const header = widget.addText(`MACRO RADAR · ${getHeaderTag(day)}`);
  header.font = Font.boldMonospacedSystemFont(10);
  header.lineLimit = 1;
  widget.addSpacer(2);

  if (notice && isDisruptionNotice(notice)) {
    const alertLine = widget.addText(`⚠ ${notice.shortBadgeZh} ${notice.nqEsScheduleZh}`);
    alertLine.font = Font.boldSystemFont(11);
    alertLine.lineLimit = 1;

    if (clusters.length > 0) {
      addLockClusterLine(widget, clusters[0], now.getTime());
    } else {
      const gcLine = widget.addText(`GC: ${notice.gcScheduleZh}`);
      gcLine.font = Font.mediumSystemFont(10);
      gcLine.textOpacity = 0.82;
      gcLine.lineLimit = 1;
    }
  } else if (clusters.length === 0) {
    const calm = widget.addText(day ? day.sessionStatusZh : "今日无高危宏观数据");
    calm.font = Font.semiboldSystemFont(11);
    calm.lineLimit = 2;
  } else {
    for (const cluster of clusters.slice(0, 2)) {
      addLockClusterLine(widget, cluster, now.getTime());
    }
  }
}

function addLockClusterLine(parent, cluster, nowMs) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 4;

  const passed = cluster.utcMs <= nowMs;
  const timeText = row.addText(cluster.timeBjt);
  timeText.font = Font.boldMonospacedSystemFont(11);
  timeText.textOpacity = passed ? 0.55 : 1;

  const titleText = row.addText(cluster.compactTitleZh);
  titleText.font = Font.semiboldSystemFont(11);
  titleText.lineLimit = 1;
  titleText.textOpacity = passed ? 0.55 : 1;

  row.addSpacer();

  const multAvg = getClusterMultiplierAvg(cluster);
  const trailingBadge = multAvg !== null && multAvg >= 2.0
    ? `${starsNumeric(cluster.maxStars)}·${formatMultiplier(multAvg)}`
    : starsNumeric(cluster.maxStars);
  const starText = row.addText(trailingBadge);
  starText.font = Font.boldMonospacedSystemFont(10);
  starText.lineLimit = 1;
  starText.textOpacity = passed ? 0.55 : 1;
}

// MARK: - Home Screen Views

function addPill(stack, text, textColor, bgColor, fontSize = 9) {
  const pill = stack.addStack();
  pill.backgroundColor = bgColor;
  pill.cornerRadius = 5;
  pill.setPadding(2, 5, 2, 5);
  const label = pill.addText(text);
  label.font = Font.boldSystemFont(fontSize);
  label.textColor = textColor;
  label.lineLimit = 1;
}

function addCboeVolatilityStrip(parent, marketVolatility) {
  const stripText = buildCboeStripText(marketVolatility);
  if (!stripText) return false;
  const inverted = Boolean(marketVolatility && marketVolatility.isTermStructureInverted);

  const bar = parent.addStack();
  bar.layoutHorizontally();
  bar.centerAlignContent();
  bar.spacing = 6;
  bar.backgroundColor = inverted ? rgb(HEX.dangerRed, 0.16) : PALETTE.cardBg;
  bar.cornerRadius = 6;
  bar.setPadding(4, 8, 4, 8);

  const text = bar.addText(`CBOE ${stripText}`);
  text.font = Font.boldMonospacedSystemFont(9);
  text.textColor = PALETTE.textSecondary;
  text.lineLimit = 1;
  text.minimumScaleFactor = 0.85;

  bar.addSpacer();

  if (inverted) {
    addPill(bar, "倒挂", PALETTE.textPrimary, PALETTE.dangerRed, 8);
  }
  return true;
}

function addEventRow(parent, ev, nowMs, showInstruments) {
  const passed = ev.utcMs <= nowMs;
  const starColor = colorForStars(ev.stars);
  const multAvg = getEventMultiplierAvg(ev);

  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 5;
  row.backgroundColor = PALETTE.cardBg;
  row.cornerRadius = 7;
  row.setPadding(4, 7, 4, 7);

  const time = row.addText(ev.timeBjt);
  time.font = Font.boldMonospacedSystemFont(11);
  time.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;

  const star = row.addText(starsNumeric(ev.stars));
  star.font = Font.boldSystemFont(9);
  star.textColor = starColor;
  star.textOpacity = passed ? 0.55 : 1;

  if (multAvg !== null) {
    const mHex = hexForMultiplier(multAvg);
    const multPill = row.addStack();
    multPill.backgroundColor = rgb(mHex, passed ? 0.10 : 0.20);
    multPill.cornerRadius = 4;
    multPill.setPadding(1, 4, 1, 4);
    const multText = multPill.addText(formatMultiplier(multAvg));
    multText.font = Font.boldMonospacedSystemFont(8);
    multText.textColor = rgb(mHex);
    multText.textOpacity = passed ? 0.55 : 1;
    multText.lineLimit = 1;
  }

  const title = row.addText(ev.titleZh);
  title.font = Font.semiboldSystemFont(11);
  title.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;
  title.lineLimit = 1;

  row.addSpacer();

  if (showInstruments && Array.isArray(ev.instruments)) {
    for (const tag of ev.instruments.slice(0, 3)) {
      const tagText = row.addText(tag);
      tagText.font = Font.boldMonospacedSystemFont(8);
      tagText.textColor = colorForInstrument(tag);
      tagText.textOpacity = passed ? 0.5 : 0.95;
    }
  }

  const metric = formatCompactMetric(ev);
  if (metric) {
    const mText = row.addText(metric);
    mText.font = Font.mediumMonospacedSystemFont(9);
    mText.textColor = ev.actual ? PALETTE.warningAmber : PALETTE.textMuted;
    mText.lineLimit = 1;
  }
}

function shortenWidgetTitle(title) {
  return String(title || "")
    .replace(/（[^）]*）/g, "")
    .replace(/英国央行利率决议/g, "英央行决议")
    .replace(/欧洲央行利率决议/g, "欧央行决议")
    .replace(/日本央行利率决议/g, "日央行决议")
    .replace(/美联储利率决议/g, "美联储决议")
    .replace(/美联储货币政策会议纪要/g, "美联储纪要")
    .replace(/欧洲央行新闻发布会/g, "欧央行发布")
    .replace(/日本央行新闻发布会/g, "日央行发布")
    .replace(/英国央行新闻发布会/g, "英央行发布")
    .replace(/美国非农就业人口/g, "美国非农")
    .replace(/美国核心PCE物价指数/g, "美核心PCE")
    .replace(/美国PCE物价指数/g, "美国PCE")
    .replace(/美国零售\/核心零售/g, "美零售/核心")
    .replace(/美国核心零售销售月率/g, "美核心零售")
    .replace(/美国零售销售控制组月率/g, "美零售控制组")
    .replace(/美国零售销售/g, "美零售销售")
    .replace(/美国标普全球制造业\/服务业PMI初值/g, "标普PMI初值")
    .replace(/美国标普全球制造业PMI初值/g, "标普制造PMI")
    .replace(/美国标普全球服务业PMI初值/g, "标普服务PMI")
    .replace(/美国标普全球PMI初值/g, "标普PMI初值")
    .replace(/美国ISM制造业PMI/g, "ISM制造PMI")
    .replace(/美国ISM非制造业PMI/g, "ISM服务PMI")
    .replace(/美国PPI\/核心PPI/g, "美PPI/核心")
    .replace(/美国CPI\/核心CPI/g, "美CPI/核心")
    .replace(/圣诞节前夕/g, "平安夜")
    .replace(/欧美圣诞—元旦跨年封盘周/g, "跨年封盘周")
    .replace(/美股四巫日/g, "美股四巫日")
    .replace(/\s*等\d+项/g, "")
    .replace(/美国/g, "美")
    .trim();
}

function getClusterCompactMetric(day, cluster) {
  if (!day || !Array.isArray(day.events) || !cluster || !Array.isArray(cluster.eventIds)) {
    return "";
  }
  const byId = new Map(day.events.map((e) => [e.id, e]));
  const parts = [];
  for (const id of cluster.eventIds) {
    const ev = byId.get(id);
    if (!ev) continue;
    const m = formatCompactMetric(ev);
    if (m && !parts.includes(m)) {
      parts.push(m);
    }
    if (parts.length >= 2) break;
  }
  return parts.join(" · ");
}

function buildUpcomingWeekItems(snapshot, todayDateBjt, nowMs, minStars, limit) {
  if (!snapshot || !Array.isArray(snapshot.days)) return [];
  const items = [];
  const seenMultiDay = new Set();

  for (const d of snapshot.days) {
    if (!d || d.dateBjt <= todayDateBjt) continue;
    if (Array.isArray(d.notices)) {
      for (const n of d.notices) {
        if (n.kind === "xmas_newyear_thin" || n.kind === "china_holiday_gc_thin") {
          if (seenMultiDay.has(n.kind)) continue;
          seenMultiDay.add(n.kind);
        }
        items.push({
          itemType: "notice",
          dateBjt: d.dateBjt,
          sortKey: `${d.dateBjt}|00:00|0`,
          priority: n.kind === "full_close" ? 100 : n.kind === "early_close" ? 90 : n.kind === "quadruple_witching" || n.kind === "dst_shift" ? 80 : 50,
          stars: n.stars,
          kind: n.kind,
          badge: n.kind === "full_close" ? "停盘"
            : n.kind === "early_close" ? "早收"
            : n.kind === "quadruple_witching" ? "四巫"
            : n.kind === "dst_shift" ? "调时"
            : n.kind === "xmas_newyear_thin" ? "封盘"
            : n.kind === "eu_holiday_thin" ? "欧休"
            : n.kind === "bond_close_thin" ? "债休"
            : "提示",
          title: shortenWidgetTitle(n.titleZh),
          timeBjt: ""
        });
      }
    }
    if (Array.isArray(d.clusters)) {
      for (const c of d.clusters) {
        if (c.maxStars < minStars || c.utcMs <= nowMs) continue;
        items.push({
          itemType: "cluster",
          dateBjt: d.dateBjt,
          sortKey: `${d.dateBjt}|${c.timeBjt}|1`,
          priority: c.maxStars * 15,
          stars: c.maxStars,
          multAvg: getClusterMultiplierAvg(c),
          timeBjt: c.timeBjt,
          title: shortenWidgetTitle(c.compactTitleZh)
        });
      }
    }
  }

  // Also ensure the nearest upcoming holiday/early-close within 30 days is included if not already in the top window
  const majorHoliday = (Array.isArray(snapshot.upcomingNotices) ? snapshot.upcomingNotices : []).find(
    (n) => n.dateBjt > todayDateBjt && (n.kind === "full_close" || n.kind === "early_close")
  );

  items.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  if (items.length <= limit) {
    if (majorHoliday && !items.some((x) => x.itemType === "notice" && x.dateBjt === majorHoliday.dateBjt)) {
      items.push({
        itemType: "notice",
        dateBjt: majorHoliday.dateBjt,
        sortKey: `${majorHoliday.dateBjt}|00:00|0`,
        priority: 95,
        stars: majorHoliday.stars,
        kind: majorHoliday.kind,
        badge: majorHoliday.kind === "full_close" ? "停盘" : "早收",
        title: shortenWidgetTitle(majorHoliday.titleZh),
        timeBjt: ""
      });
    }
    return items.slice(0, limit);
  }

  const selected = [];
  const ranked = [...items].sort((a, b) => {
    const score = (x) => {
      if (x.itemType === "notice") {
        if (x.kind === "full_close") return 96;
        if (x.kind === "early_close") return 94;
        if (x.kind === "quadruple_witching" || x.kind === "dst_shift") return 88;
        return 60;
      }
      if (x.stars >= 5) return 98;
      if (x.stars === 4) return 80;
      return 65;
    };
    const diff = score(b) - score(a);
    return diff !== 0 ? diff : a.sortKey.localeCompare(b.sortKey);
  });

  const hasHolidayInTop = ranked.slice(0, limit).some(
    (x) => x.itemType === "notice" && (x.kind === "full_close" || x.kind === "early_close")
  );
  const reserveHoliday = Boolean(majorHoliday) && !hasHolidayInTop;
  const takeCount = reserveHoliday ? Math.max(1, limit - 1) : limit;
  selected.push(...ranked.slice(0, takeCount));

  if (reserveHoliday && majorHoliday) {
    selected.push({
      itemType: "notice",
      dateBjt: majorHoliday.dateBjt,
      sortKey: `${majorHoliday.dateBjt}|00:00|0`,
      priority: 95,
      stars: majorHoliday.stars,
      kind: majorHoliday.kind,
      badge: majorHoliday.kind === "full_close" ? "停盘" : "早收",
      title: shortenWidgetTitle(majorHoliday.titleZh),
      timeBjt: ""
    });
  }

  selected.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  return selected.slice(0, limit);
}

function addHairlineH(parent) {
  const line = parent.addStack();
  line.backgroundColor = rgb("#263147", 0.9);
  line.size = new Size(0, 1);
  const sp = line.addSpacer();
  return sp;
}

function addCompactWeekRow(parent, item, showTime) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 4;

  const dText = row.addText(shortDateLabel(item.dateBjt));
  dText.font = Font.boldMonospacedSystemFont(9);
  dText.textColor = PALETTE.textSecondary;
  dText.lineLimit = 1;

  if (item.itemType === "notice") {
    const nHex = hexForNoticeKind(item.kind);
    addPill(row, item.badge, rgb(nHex), rgb(nHex, 0.22), 8);
    const t = row.addText(item.title);
    t.font = Font.semiboldSystemFont(9.5);
    t.textColor = rgb(nHex);
    t.lineLimit = 1;
    t.minimumScaleFactor = 0.85;
  } else {
    if (showTime && item.timeBjt) {
      const tm = row.addText(item.timeBjt);
      tm.font = Font.mediumMonospacedSystemFont(8.5);
      tm.textColor = PALETTE.textMuted;
      tm.lineLimit = 1;
    }
    const sHex = hexForStars(item.stars);
    const sText = row.addText(starsNumeric(item.stars));
    sText.font = Font.boldSystemFont(8.5);
    sText.textColor = rgb(sHex);
    sText.lineLimit = 1;

    const t = row.addText(item.title);
    t.font = Font.semiboldSystemFont(9.5);
    t.textColor = PALETTE.textPrimary;
    t.lineLimit = 1;
    t.minimumScaleFactor = 0.85;

    if (item.multAvg && item.multAvg >= 1.2) {
      const mText = row.addText(formatMultiplier(item.multAvg));
      mText.font = Font.boldMonospacedSystemFont(8);
      mText.textColor = rgb(hexForMultiplier(item.multAvg));
      mText.lineLimit = 1;
    }
  }
  row.addSpacer();
}

function renderSystemSmall(widget, snapshot, day, now, minStars, mode) {
  applyDarkOledBackground(widget);
  widget.setPadding(10, 10, 10, 10);

  const riskHex = hexForRiskLevel(day ? day.riskLevel : "calm");
  const notice = getPrimaryNotice(day);
  const clusters = getPrioritizedClusters(day, now.getTime(), minStars, 2);
  const weekItems = buildUpcomingWeekItems(snapshot, day ? day.dateBjt : toBjtParts(now).dateBjt, now.getTime(), minStars, 2);
  const vol = snapshot ? snapshot.marketVolatility : null;

  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  header.spacing = 4;
  const dateText = header.addText(day ? `${shortDateLabel(day.dateBjt)}${day.weekdayZh.replace("周", "")}` : "今日");
  dateText.font = Font.boldMonospacedSystemFont(10.5);
  dateText.textColor = PALETTE.textPrimary;
  dateText.lineLimit = 1;
  header.addSpacer();
  if (vol && vol.isTermStructureInverted) {
    addPill(header, "倒挂", PALETTE.textPrimary, PALETTE.dangerRed, 7.5);
  }
  addPill(header, getHeaderTag(day), rgb(riskHex), rgb(riskHex, 0.24), 8.5);

  widget.addSpacer(4);

  if (notice) {
    const nHex = hexForNoticeKind(notice.kind);
    const nBox = widget.addStack();
    nBox.backgroundColor = rgb(nHex, 0.16);
    nBox.cornerRadius = 4;
    nBox.setPadding(2, 5, 2, 5);
    const nText = nBox.addText(`⚠ ${notice.shortBadgeZh}`);
    nText.font = Font.boldSystemFont(8.5);
    nText.textColor = rgb(nHex);
    nText.lineLimit = 1;
    widget.addSpacer(3);
  }

  const maxToday = notice ? 1 : 2;
  if (clusters.length === 0) {
    const empty = widget.addText("今日无 ≥" + minStars + "★ 数据");
    empty.font = Font.semiboldSystemFont(10);
    empty.textColor = PALETTE.textSecondary;
    empty.lineLimit = 1;
  } else {
    for (const cluster of clusters.slice(0, maxToday)) {
      const passed = cluster.utcMs <= now.getTime();
      const row = widget.addStack();
      row.layoutHorizontally();
      row.centerAlignContent();
      row.spacing = 3;
      const t = row.addText(cluster.timeBjt);
      t.font = Font.boldMonospacedSystemFont(9.5);
      t.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;
      const s = row.addText(starsNumeric(cluster.maxStars));
      s.font = Font.boldSystemFont(8.5);
      s.textColor = colorForStars(cluster.maxStars);
      s.textOpacity = passed ? 0.5 : 1;
      const ttl = row.addText(shortenWidgetTitle(cluster.compactTitleZh));
      ttl.font = Font.semiboldSystemFont(9.5);
      ttl.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;
      ttl.lineLimit = 1;
      ttl.minimumScaleFactor = 0.82;
      widget.addSpacer(2);
    }
  }

  widget.addSpacer(4);
  addHairlineH(widget);
  widget.addSpacer(4);

  const wLabel = widget.addText("未来一周");
  wLabel.font = Font.boldSystemFont(8);
  wLabel.textColor = PALETTE.warningAmber;
  widget.addSpacer(2);

  if (weekItems.length === 0) {
    const noW = widget.addText("近期日程清淡");
    noW.font = Font.regularSystemFont(9);
    noW.textColor = PALETTE.textMuted;
  } else {
    for (const item of weekItems.slice(0, 2)) {
      addCompactWeekRow(widget, item, false);
      widget.addSpacer(2);
    }
  }

  widget.addSpacer();

  const foot = widget.addStack();
  foot.layoutHorizontally();
  foot.centerAlignContent();
  if (vol && vol.vix) {
    const vTxt = foot.addText(`VIX ${vol.vix.close.toFixed(1)}${vol.vxn ? " · VXN " + vol.vxn.close.toFixed(1) : ""}`);
    vTxt.font = Font.mediumMonospacedSystemFont(8);
    vTxt.textColor = PALETTE.textMuted;
    vTxt.lineLimit = 1;
  } else if (mode !== "live") {
    const mTxt = foot.addText(mode === "cache" ? "离线缓存" : "示例");
    mTxt.font = Font.regularSystemFont(8);
    mTxt.textColor = PALETTE.textMuted;
  }
  foot.addSpacer();
}

function renderSystemMedium(widget, snapshot, day, now, minStars, mode) {
  applyDarkOledBackground(widget);
  widget.setPadding(10, 12, 10, 12);

  const riskHex = hexForRiskLevel(day ? day.riskLevel : "calm");
  const notice = getPrimaryNotice(day);
  const todayClusters = getPrioritizedClusters(day, now.getTime(), minStars, notice ? 2 : 3);
  const weekItems = buildUpcomingWeekItems(snapshot, day ? day.dateBjt : toBjtParts(now).dateBjt, now.getTime(), minStars, 5);
  const vol = snapshot ? snapshot.marketVolatility : null;

  // Top Header Bar: Date + Risk Badge + Live CBOE Volatility Strip
  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  header.spacing = 5;

  const dLabel = header.addText(day ? `${shortDateLabel(day.dateBjt)} ${day.weekdayZh}` : "今日雷达");
  dLabel.font = Font.boldMonospacedSystemFont(11);
  dLabel.textColor = PALETTE.textPrimary;
  dLabel.lineLimit = 1;

  addPill(header, day ? day.riskBadgeZh : "平静", rgb(riskHex), rgb(riskHex, 0.24), 8.5);

  header.addSpacer();

  if (vol) {
    const parts = [];
    if (vol.vxn) parts.push(`VXN ${vol.vxn.close.toFixed(1)}`);
    if (vol.vix) parts.push(`VIX ${vol.vix.close.toFixed(1)}`);
    if (vol.gvz) parts.push(`GVZ ${vol.gvz.close.toFixed(1)}`);
    if (parts.length > 0) {
      const cText = header.addText(parts.join("·"));
      cText.font = Font.boldMonospacedSystemFont(8.5);
      cText.textColor = PALETTE.textSecondary;
      cText.lineLimit = 1;
      cText.minimumScaleFactor = 0.8;
    }
    if (vol.isTermStructureInverted) {
      addPill(header, "倒挂", PALETTE.textPrimary, PALETTE.dangerRed, 7.5);
    }
  } else if (mode !== "live") {
    const mBadge = header.addText(mode === "cache" ? "缓存" : "示例");
    mBadge.font = Font.mediumSystemFont(8.5);
    mBadge.textColor = PALETTE.textMuted;
  }

  widget.addSpacer(5);
  addHairlineH(widget);
  widget.addSpacer(6);

  // Two-Column High-Density Split: Left = Today (BJT), Right = Upcoming Week & Holidays
  const body = widget.addStack();
  body.layoutHorizontally();
  body.topAlignContent();
  body.spacing = 8;

  // Left Column: Today
  const leftCol = body.addStack();
  leftCol.layoutVertically();
  leftCol.size = new Size(134, 0);

  const leftHead = leftCol.addStack();
  leftHead.layoutHorizontally();
  leftHead.centerAlignContent();
  const lTitle = leftHead.addText("今日催化 · BJT");
  lTitle.font = Font.boldSystemFont(9);
  lTitle.textColor = PALETTE.warningAmber;
  leftHead.addSpacer();
  leftCol.addSpacer(4);

  if (notice) {
    const nHex = hexForNoticeKind(notice.kind);
    const nBox = leftCol.addStack();
    nBox.backgroundColor = rgb(nHex, 0.16);
    nBox.cornerRadius = 5;
    nBox.setPadding(2.5, 5, 2.5, 5);
    const nText = nBox.addText(`⚠ ${notice.shortBadgeZh}`);
    nText.font = Font.boldSystemFont(8.5);
    nText.textColor = rgb(nHex);
    nText.lineLimit = 1;
    leftCol.addSpacer(4);
  }

  if (todayClusters.length === 0) {
    const calmTitle = leftCol.addText(`无 ≥${minStars}★ 催化`);
    calmTitle.font = Font.boldSystemFont(11);
    calmTitle.textColor = PALETTE.textPrimary;
    leftCol.addSpacer(2);
    const calmSub = leftCol.addText(day ? day.sessionStatusZh : "CME 正常开盘");
    calmSub.font = Font.regularSystemFont(9);
    calmSub.textColor = PALETTE.textMuted;
    calmSub.lineLimit = 2;
    const nextC = getNextUpcomingCluster(snapshot, now.getTime(), minStars);
    if (nextC) {
      leftCol.addSpacer(5);
      const cd = leftCol.addText(`下个 ${shortDateLabel(nextC.dateBjt)} ${nextC.timeBjt}`);
      cd.font = Font.boldMonospacedSystemFont(8.5);
      cd.textColor = PALETTE.infoBlue;
      cd.lineLimit = 1;
    }
  } else {
    for (let i = 0; i < todayClusters.length; i += 1) {
      const c = todayClusters[i];
      const passed = c.utcMs <= now.getTime();
      const sColor = colorForStars(c.maxStars);
      const multAvg = getClusterMultiplierAvg(c);
      const metric = getClusterCompactMetric(day, c);

      const card = leftCol.addStack();
      card.layoutVertically();
      card.backgroundColor = PALETTE.cardBg;
      card.cornerRadius = 6;
      card.setPadding(4, 6, 4, 6);

      const r1 = card.addStack();
      r1.layoutHorizontally();
      r1.centerAlignContent();
      r1.spacing = 4;

      const tTxt = r1.addText(c.timeBjt);
      tTxt.font = Font.boldMonospacedSystemFont(10);
      tTxt.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;

      const sTxt = r1.addText(starsNumeric(c.maxStars));
      sTxt.font = Font.boldSystemFont(8.5);
      sTxt.textColor = sColor;
      sTxt.textOpacity = passed ? 0.55 : 1;

      if (multAvg !== null) {
        const mHex = hexForMultiplier(multAvg);
        const mTxt = r1.addText(formatMultiplier(multAvg));
        mTxt.font = Font.boldMonospacedSystemFont(8.5);
        mTxt.textColor = rgb(mHex);
        mTxt.textOpacity = passed ? 0.55 : 1;
      }
      r1.addSpacer();

      const nameTxt = card.addText(shortenWidgetTitle(c.compactTitleZh));
      nameTxt.font = Font.boldSystemFont(10);
      nameTxt.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;
      nameTxt.lineLimit = 1;
      nameTxt.minimumScaleFactor = 0.85;

      if (metric && todayClusters.length <= 2) {
        const metTxt = card.addText(metric);
        metTxt.font = Font.mediumMonospacedSystemFont(8);
        metTxt.textColor = PALETTE.textMuted;
        metTxt.lineLimit = 1;
        metTxt.minimumScaleFactor = 0.82;
      }

      if (i < todayClusters.length - 1) leftCol.addSpacer(4);
    }
  }
  leftCol.addSpacer();

  // Hairline Vertical Divider
  const vDiv = body.addStack();
  vDiv.backgroundColor = rgb("#263147", 0.9);
  vDiv.size = new Size(1, 108);

  // Right Column: Next 7 Days & Upcoming Holidays
  const rightCol = body.addStack();
  rightCol.layoutVertically();

  const rightHead = rightCol.addStack();
  rightHead.layoutHorizontally();
  rightHead.centerAlignContent();
  const rTitle = rightHead.addText("未来一周 & 休市");
  rTitle.font = Font.boldSystemFont(9);
  rTitle.textColor = PALETTE.infoBlue;
  rightHead.addSpacer();
  rightCol.addSpacer(4);

  if (weekItems.length === 0) {
    const emptyW = rightCol.addText("未来一周暂无重点催化或休市");
    emptyW.font = Font.regularSystemFont(9.5);
    emptyW.textColor = PALETTE.textMuted;
    emptyW.lineLimit = 2;
  } else {
    for (let i = 0; i < weekItems.length; i += 1) {
      addCompactWeekRow(rightCol, weekItems[i], true);
      if (i < weekItems.length - 1) rightCol.addSpacer(4.5);
    }
  }
  rightCol.addSpacer();
}

function renderSystemLarge(widget, snapshot, day, now, minStars, mode) {
  applyDarkOledBackground(widget);
  widget.setPadding(14, 14, 14, 14);

  const riskHex = hexForRiskLevel(day ? day.riskLevel : "calm");
  const notice = getPrimaryNotice(day);
  const nextCluster = getNextUpcomingCluster(snapshot, now.getTime(), minStars);
  const hasCboeStrip = Boolean(buildCboeStripText(snapshot ? snapshot.marketVolatility : null));
  const maxRows = Math.max(3, 5 - (notice ? 1 : 0) - (hasCboeStrip ? 1 : 0));
  const events = getPrioritizedEvents(day, now.getTime(), minStars, maxRows);
  const upcomingNotices = getUpcomingNotices(snapshot, now);

  // Header
  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();

  const titleCol = header.addStack();
  titleCol.layoutVertically();
  const topLine = titleCol.addStack();
  topLine.layoutHorizontally();
  topLine.spacing = 6;
  const brand = topLine.addText("MACRO RADAR");
  brand.font = Font.boldMonospacedSystemFont(11);
  brand.textColor = PALETTE.warningAmber;
  if (day) {
    const dt = topLine.addText(`${day.dateBjt} ${day.weekdayZh}`);
    dt.font = Font.boldMonospacedSystemFont(11);
    dt.textColor = PALETTE.textPrimary;
  }
  const sess = titleCol.addText(day ? day.sessionStatusZh : "CME 常规交易");
  sess.font = Font.mediumSystemFont(10);
  sess.textColor = PALETTE.textMuted;
  sess.lineLimit = 1;

  header.addSpacer();
  addPill(header, day ? day.riskBadgeZh : "平静", rgb(riskHex), rgb(riskHex, 0.22), 10);

  widget.addSpacer(8);

  // Next catalyst countdown bar
  if (nextCluster) {
    const sHex = hexForStars(nextCluster.maxStars);
    const bar = widget.addStack();
    bar.backgroundColor = rgb(sHex, 0.14);
    bar.cornerRadius = 7;
    bar.setPadding(5, 8, 5, 8);
    const cd = formatCountdown(nextCluster.utcMs, now.getTime());
    const text = bar.addText(`⏱ 下个催化：${nextCluster.timeBjt} ${nextCluster.compactTitleZh} · 剩 ${cd}`);
    text.font = Font.semiboldSystemFont(10);
    text.textColor = PALETTE.textPrimary;
    text.lineLimit = 1;
    widget.addSpacer(7);
  }

  // Today holiday/early-close card
  if (notice) {
    const nHex = hexForNoticeKind(notice.kind);
    const box = widget.addStack();
    box.layoutVertically();
    box.backgroundColor = rgb(nHex, 0.14);
    box.cornerRadius = 7;
    box.setPadding(6, 8, 6, 8);

    const nTitle = box.addText(`⚠ ${notice.shortBadgeZh} · ${notice.titleZh}`);
    nTitle.font = Font.boldSystemFont(10);
    nTitle.textColor = rgb(nHex);
    nTitle.lineLimit = 1;

    const nSched = box.addText(`NQ/ES: ${notice.nqEsScheduleZh} | GC: ${notice.gcScheduleZh}`);
    nSched.font = Font.mediumSystemFont(9);
    nSched.textColor = PALETTE.textSecondary;
    nSched.lineLimit = 1;
    widget.addSpacer(7);
  }

  // Events list (clustered so identical timestamps do not waste rows)
  const todayClusters = getPrioritizedClusters(day, now.getTime(), minStars, notice ? 2 : 3);
  const weekItems = buildUpcomingWeekItems(snapshot, day ? day.dateBjt : toBjtParts(now).dateBjt, now.getTime(), minStars, 5);

  const secLabel = widget.addText(`今日北京时间催化（≥${minStars}★${mode === "cache" ? " · 离线缓存" : mode === "demo" ? " · 示例" : ""}）`);
  secLabel.font = Font.boldSystemFont(10);
  secLabel.textColor = PALETTE.warningAmber;
  widget.addSpacer(4);

  if (todayClusters.length === 0) {
    const none = widget.addText(`今日无 ≥${minStars}★ 宏观催化，专注盘面与风控。`);
    none.font = Font.mediumSystemFont(10.5);
    none.textColor = PALETTE.textSecondary;
  } else {
    for (let i = 0; i < todayClusters.length; i += 1) {
      const c = todayClusters[i];
      const passed = c.utcMs <= now.getTime();
      const sColor = colorForStars(c.maxStars);
      const multAvg = getClusterMultiplierAvg(c);
      const metric = getClusterCompactMetric(day, c);

      const row = widget.addStack();
      row.layoutHorizontally();
      row.centerAlignContent();
      row.spacing = 5;
      row.backgroundColor = PALETTE.cardBg;
      row.cornerRadius = 7;
      row.setPadding(4, 7, 4, 7);

      const t = row.addText(c.timeBjt);
      t.font = Font.boldMonospacedSystemFont(10.5);
      t.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;

      const s = row.addText(starsNumeric(c.maxStars));
      s.font = Font.boldSystemFont(9);
      s.textColor = sColor;
      s.textOpacity = passed ? 0.55 : 1;

      if (multAvg !== null) {
        const mHex = hexForMultiplier(multAvg);
        addPill(row, formatMultiplier(multAvg), rgb(mHex), rgb(mHex, passed ? 0.10 : 0.20), 8);
      }

      const ttl = row.addText(shortenWidgetTitle(c.compactTitleZh));
      ttl.font = Font.semiboldSystemFont(10.5);
      ttl.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;
      ttl.lineLimit = 1;

      row.addSpacer();

      if (metric) {
        const mTxt = row.addText(metric);
        mTxt.font = Font.mediumMonospacedSystemFont(8.5);
        mTxt.textColor = PALETTE.textMuted;
        mTxt.lineLimit = 1;
      }

      if (i < todayClusters.length - 1) widget.addSpacer(4);
    }
  }

  widget.addSpacer(7);
  addHairlineH(widget);
  widget.addSpacer(6);

  const weekHead = widget.addText("未来一周重点催化 & 休市雷达");
  weekHead.font = Font.boldSystemFont(10);
  weekHead.textColor = PALETTE.infoBlue;
  widget.addSpacer(4);

  if (weekItems.length === 0) {
    const calmFoot = widget.addText("未来一周暂无重点催化或特殊休市");
    calmFoot.font = Font.regularSystemFont(10);
    calmFoot.textColor = PALETTE.textMuted;
  } else {
    for (let i = 0; i < weekItems.length; i += 1) {
      addCompactWeekRow(widget, weekItems[i], true);
      if (i < weekItems.length - 1) widget.addSpacer(4);
    }
  }

  widget.addSpacer();

  // Compact 1-line CBOE Volatility Strip (null-safe)
  addCboeVolatilityStrip(widget, snapshot ? snapshot.marketVolatility : null);
}

async function main() {
  const now = new Date();
  const { url, minStars } = parseWidgetConfig();
  const { snapshot, mode } = await loadSnapshot(url, now);
  const day = getActiveBriefing(snapshot, now);

  const widget = new ListWidget();
  widget.url = WEB_DASHBOARD_URL;
  widget.refreshAfterDate = new Date(now.getTime() + REFRESH_INTERVAL_MINUTES * 60 * 1000);

  const runsInWidget = Boolean(typeof config !== "undefined" && config.runsInWidget);
  const family = (typeof config !== "undefined" && config.widgetFamily)
    ? config.widgetFamily
    : "medium";

  switch (family) {
    case "accessoryInline":
      renderAccessoryInline(widget, snapshot, day, now, minStars);
      break;
    case "accessoryCircular":
      renderAccessoryCircular(widget, day, now, minStars);
      break;
    case "accessoryRectangular":
      renderAccessoryRectangular(widget, day, now, minStars);
      break;
    case "small":
      renderSystemSmall(widget, snapshot, day, now, minStars, mode);
      break;
    case "large":
      renderSystemLarge(widget, snapshot, day, now, minStars, mode);
      break;
    case "medium":
    default:
      renderSystemMedium(widget, snapshot, day, now, minStars, mode);
      break;
  }

  if (runsInWidget) {
    Script.setWidget(widget);
  } else if (family === "small") {
    await widget.presentSmall();
  } else if (family === "medium") {
    await widget.presentMedium();
  } else if (family === "accessoryRectangular" && typeof widget.presentAccessoryRectangular === "function") {
    await widget.presentAccessoryRectangular();
  } else if (family === "accessoryCircular" && typeof widget.presentAccessoryCircular === "function") {
    await widget.presentAccessoryCircular();
  } else if (family === "accessoryInline" && typeof widget.presentAccessoryInline === "function") {
    await widget.presentAccessoryInline();
  } else {
    await widget.presentLarge();
  }
  Script.complete();
}

main();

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

function renderSystemSmall(widget, day, now, minStars, mode) {
  applyDarkOledBackground(widget);
  widget.setPadding(12, 12, 12, 12);

  const riskHex = hexForRiskLevel(day ? day.riskLevel : "calm");
  const notice = getPrimaryNotice(day);
  const clusters = getPrioritizedClusters(day, now.getTime(), minStars, 2);

  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  const dateText = header.addText(day ? `${shortDateLabel(day.dateBjt)} ${day.weekdayZh}` : "今日雷达");
  dateText.font = Font.boldMonospacedSystemFont(11);
  dateText.textColor = PALETTE.textSecondary;
  header.addSpacer();
  addPill(header, getHeaderTag(day), rgb(riskHex), rgb(riskHex, 0.22), 10);

  widget.addSpacer(5);

  if (notice) {
    const nHex = hexForNoticeKind(notice.kind);
    const nBox = widget.addStack();
    nBox.backgroundColor = rgb(nHex, 0.16);
    nBox.cornerRadius = 5;
    nBox.setPadding(3, 6, 3, 6);
    const nText = nBox.addText(`⚠ ${notice.shortBadgeZh}`);
    nText.font = Font.boldSystemFont(10);
    nText.textColor = rgb(nHex);
    nText.lineLimit = 1;
  } else {
    const status = widget.addText(day ? day.sessionStatusZh : "CME 常规交易");
    status.font = Font.mediumSystemFont(10);
    status.textColor = PALETTE.textMuted;
    status.lineLimit = 1;
  }

  widget.addSpacer();

  if (clusters.length === 0) {
    const empty = widget.addText("无高危宏观数据");
    empty.font = Font.boldSystemFont(12);
    empty.textColor = PALETTE.textPrimary;
    const sub = widget.addText("保持节奏 · 留意流动性");
    sub.font = Font.regularSystemFont(10);
    sub.textColor = PALETTE.textMuted;
  } else {
    for (const cluster of clusters.slice(0, 2)) {
      const passed = cluster.utcMs <= now.getTime();
      const sColor = colorForStars(cluster.maxStars);

      const line1 = widget.addStack();
      line1.layoutHorizontally();
      line1.spacing = 4;
      const t = line1.addText(cluster.timeBjt);
      t.font = Font.boldMonospacedSystemFont(11);
      t.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;
      const s = line1.addText(starsFilled(cluster.maxStars));
      s.font = Font.boldSystemFont(9);
      s.textColor = sColor;
      s.textOpacity = passed ? 0.5 : 1;

      const multAvg = getClusterMultiplierAvg(cluster);
      if (multAvg !== null) {
        const mHex = hexForMultiplier(multAvg);
        const mText = line1.addText(formatMultiplier(multAvg));
        mText.font = Font.boldMonospacedSystemFont(9);
        mText.textColor = rgb(mHex);
        mText.textOpacity = passed ? 0.5 : 1;
      }

      const title = widget.addText(cluster.compactTitleZh);
      title.font = Font.semiboldSystemFont(11);
      title.textColor = passed ? PALETTE.textMuted : PALETTE.textPrimary;
      title.lineLimit = 1;
      widget.addSpacer(4);
    }
  }

  if (mode !== "live") {
    const modeTag = widget.addText(mode === "cache" ? "离线缓存" : "示例模式");
    modeTag.font = Font.regularSystemFont(8);
    modeTag.textColor = PALETTE.textMuted;
  }
}

function renderSystemMedium(widget, day, now, minStars, mode) {
  applyDarkOledBackground(widget);
  widget.setPadding(12, 14, 12, 14);

  const riskHex = hexForRiskLevel(day ? day.riskLevel : "calm");
  const notice = getPrimaryNotice(day);
  const events = getPrioritizedEvents(day, now.getTime(), minStars, notice ? 2 : 3);

  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  header.spacing = 6;

  const brand = header.addText("MACRO RADAR");
  brand.font = Font.boldMonospacedSystemFont(10);
  brand.textColor = PALETTE.warningAmber;

  if (day) {
    const dLabel = header.addText(`${shortDateLabel(day.dateBjt)} ${day.weekdayZh}`);
    dLabel.font = Font.boldMonospacedSystemFont(11);
    dLabel.textColor = PALETTE.textPrimary;
  }

  if (mode !== "live") {
    const badge = header.addText(mode === "cache" ? "缓存" : "示例");
    badge.font = Font.mediumSystemFont(9);
    badge.textColor = PALETTE.textMuted;
  }

  header.addSpacer();
  addPill(header, day ? day.riskBadgeZh : "平静", rgb(riskHex), rgb(riskHex, 0.22), 10);

  widget.addSpacer(6);

  if (notice) {
    const nHex = hexForNoticeKind(notice.kind);
    const bar = widget.addStack();
    bar.backgroundColor = rgb(nHex, 0.16);
    bar.cornerRadius = 6;
    bar.setPadding(4, 8, 4, 8);
    const nText = bar.addText(`⚠ ${notice.shortBadgeZh}：${notice.nqEsScheduleZh}`);
    nText.font = Font.boldSystemFont(10);
    nText.textColor = rgb(nHex);
    nText.lineLimit = 1;
    widget.addSpacer(6);
  }

  if (events.length === 0) {
    widget.addSpacer();
    const status = widget.addText(day ? day.sessionStatusZh : "今日宏观日程清淡");
    status.font = Font.boldSystemFont(13);
    status.textColor = PALETTE.textPrimary;
    const sub = widget.addText(`NQ / ES / GC 无 ≥${minStars}★ 宏观催化`);
    sub.font = Font.regularSystemFont(11);
    sub.textColor = PALETTE.textMuted;
    widget.addSpacer();
  } else {
    for (let i = 0; i < events.length; i += 1) {
      addEventRow(widget, events[i], now.getTime(), true);
      if (i < events.length - 1) widget.addSpacer(5);
    }
  }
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

  // Events list
  const secLabel = widget.addText(`今日北京时间日程（≥${minStars}★${mode === "cache" ? " · 离线缓存" : mode === "demo" ? " · 示例" : ""}）`);
  secLabel.font = Font.boldSystemFont(10);
  secLabel.textColor = PALETTE.textMuted;
  widget.addSpacer(5);

  if (events.length === 0) {
    const none = widget.addText(`今日无 ≥${minStars}★ 宏观催化，专注盘面与风控。`);
    none.font = Font.mediumSystemFont(11);
    none.textColor = PALETTE.textSecondary;
  } else {
    for (let i = 0; i < events.length; i += 1) {
      addEventRow(widget, events[i], now.getTime(), true);
      if (i < events.length - 1) widget.addSpacer(4);
    }
  }

  widget.addSpacer();

  // Compact 1-line CBOE Volatility Strip (null-safe)
  if (addCboeVolatilityStrip(widget, snapshot ? snapshot.marketVolatility : null)) {
    widget.addSpacer(6);
  }

  // Upcoming holiday/early-close radar footer
  const footHeader = widget.addText("近期休市 / 提前收盘雷达");
  footHeader.font = Font.boldSystemFont(10);
  footHeader.textColor = PALETTE.warningAmber;
  widget.addSpacer(3);

  if (upcomingNotices.length === 0) {
    const calmFoot = widget.addText("未来 30 天无 CME 特殊休市安排");
    calmFoot.font = Font.regularSystemFont(10);
    calmFoot.textColor = PALETTE.textMuted;
  } else {
    for (const item of upcomingNotices.slice(0, 2)) {
      const nHex = hexForNoticeKind(item.kind);
      const row = widget.addStack();
      row.layoutHorizontally();
      row.spacing = 5;

      const dText = row.addText(shortDateLabel(item.dateBjt));
      dText.font = Font.boldMonospacedSystemFont(10);
      dText.textColor = PALETTE.textPrimary;

      const bText = row.addText(item.shortBadgeZh);
      bText.font = Font.boldSystemFont(9);
      bText.textColor = rgb(nHex);

      const tText = row.addText(item.titleZh);
      tText.font = Font.regularSystemFont(10);
      tText.textColor = PALETTE.textSecondary;
      tText.lineLimit = 1;
      row.addSpacer();
    }
  }
}

async function main() {
  const now = new Date();
  const { url, minStars } = parseWidgetConfig();
  const { snapshot, mode } = await loadSnapshot(url, now);
  const day = getActiveBriefing(snapshot, now);

  const widget = new ListWidget();
  widget.refreshAfterDate = new Date(now.getTime() + REFRESH_INTERVAL_MINUTES * 60 * 1000);

  const runsInWidget = Boolean(typeof config !== "undefined" && config.runsInWidget);
  const family = (typeof config !== "undefined" && config.widgetFamily)
    ? config.widgetFamily
    : (runsInWidget ? "medium" : "large");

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
      renderSystemSmall(widget, day, now, minStars, mode);
      break;
    case "large":
      renderSystemLarge(widget, snapshot, day, now, minStars, mode);
      break;
    case "medium":
    default:
      renderSystemMedium(widget, day, now, minStars, mode);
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

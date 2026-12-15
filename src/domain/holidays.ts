import {
  addDaysBjt,
  ctLocalToUtcMs,
  formatBjtRelativeHalt,
  getBjtWeekday,
  makeBjtDate,
  nyLocalToUtcMs,
  parseBjtDateParts,
  type WeekdayIndex,
} from './time.ts';
import type { BjtDate, InstrumentTag, SessionNotice, SessionNoticeKind } from './types.ts';

const ALL_INSTRUMENTS: readonly InstrumentTag[] = ['NQ', 'ES', 'GC'];
const INDEX_INSTRUMENTS: readonly InstrumentTag[] = ['NQ', 'ES'];
const GC_ONLY_INSTRUMENTS: readonly InstrumentTag[] = ['GC'];

const NOTICE_KIND_PRIORITY: Readonly<Record<SessionNoticeKind, number>> = {
  full_close: 10,
  early_close: 9,
  quadruple_witching: 8,
  dst_shift: 7,
  xmas_newyear_thin: 6,
  bond_close_thin: 5,
  pre_holiday_thin: 4,
  eu_holiday_thin: 3,
  month_end_rebalance: 2,
  china_holiday_gc_thin: 1,
};

const CNY_DAY1_BY_YEAR: Readonly<Record<number, BjtDate>> = {
  2025: makeBjtDate(2025, 1, 29),
  2026: makeBjtDate(2026, 2, 17),
  2027: makeBjtDate(2027, 2, 6),
  2028: makeBjtDate(2028, 1, 26),
};

interface NyseHolidayEntry {
  readonly slug: string;
  readonly dateBjt: BjtDate;
  readonly holidayZh: string;
  readonly isFullClose: boolean;
}

function nthWeekdayOfMonth(
  year: number,
  month: number,
  weekday: WeekdayIndex,
  nth: number,
): BjtDate {
  const firstDay = makeBjtDate(year, month, 1);
  const firstWeekday = getBjtWeekday(firstDay).index;
  const offset = (weekday - firstWeekday + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return makeBjtDate(year, month, day);
}

function lastWeekdayOfMonth(year: number, month: number, weekday: WeekdayIndex): BjtDate {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastDay = makeBjtDate(year, month, daysInMonth);
  const lastWeekday = getBjtWeekday(lastDay).index;
  const backOffset = (lastWeekday - weekday + 7) % 7;
  return makeBjtDate(year, month, daysInMonth - backOffset);
}

function observedUsFixedHoliday(year: number, month: number, day: number): BjtDate {
  const base = makeBjtDate(year, month, day);
  const weekday = getBjtWeekday(base).index;
  if (weekday === 6) {
    return addDaysBjt(base, -1);
  }
  if (weekday === 0) {
    return addDaysBjt(base, 1);
  }
  return base;
}

function observedNewYearsDay(year: number): BjtDate {
  const jan1 = makeBjtDate(year, 1, 1);
  const weekday = getBjtWeekday(jan1).index;
  if (weekday === 0) {
    return makeBjtDate(year, 1, 2);
  }
  return jan1;
}

function observedUkBoxingDay(year: number): BjtDate {
  const dec25Weekday = getBjtWeekday(makeBjtDate(year, 12, 25)).index;
  if (dec25Weekday === 5) {
    // Dec 25 Fri -> Dec 26 Sat -> substitute Mon Dec 28
    return makeBjtDate(year, 12, 28);
  }
  if (dec25Weekday === 6) {
    // Dec 25 Sat, Dec 26 Sun -> substitutes Mon Dec 27 & Tue Dec 28
    return makeBjtDate(year, 12, 28);
  }
  return makeBjtDate(year, 12, 26);
}

function getEasterSunday(year: number): BjtDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return makeBjtDate(year, month, day);
}

function buildFullCloseNotice(slug: string, dateBjt: BjtDate, holidayZh: string): SessionNotice {
  return {
    kind: 'full_close',
    id: `notice:${dateBjt}:${slug}`,
    dateBjt,
    stars: 5,
    titleZh: holidayZh,
    shortBadgeZh: '全天休市',
    nqEsScheduleZh: '美股与 CME NQ/ES 全天休市',
    gcScheduleZh: 'COMEX GC 全天休市',
    liquidityNoteZh: `${holidayZh}美盘与 CME/COMEX 期货全天休市，无盘中流动性。`,
    affectedInstruments: ALL_INSTRUMENTS,
  };
}

function buildCmeHolidayEarlyHaltNotice(
  slug: string,
  dateBjt: BjtDate,
  holidayZh: string,
): SessionNotice {
  const { year, month, day } = parseBjtDateParts(dateBjt);
  const nqEsHaltMs = ctLocalToUtcMs(year, month, day, 12, 0);
  const gcHaltMs = ctLocalToUtcMs(year, month, day, 13, 30);
  const nqEsHaltBjt = formatBjtRelativeHalt(dateBjt, nqEsHaltMs);
  const gcHaltBjt = formatBjtRelativeHalt(dateBjt, gcHaltMs);

  return {
    kind: 'early_close',
    id: `notice:${dateBjt}:${slug}`,
    dateBjt,
    stars: 4,
    titleZh: holidayZh,
    shortBadgeZh: '美股休市·期货提前停盘',
    nqEsScheduleZh: `美股全天休市，CME NQ/ES 12:00 CT（${nqEsHaltBjt}）提前休市`,
    gcScheduleZh: `COMEX GC 13:30 CT（${gcHaltBjt}）提前休市`,
    liquidityNoteZh: '美股休市叠加期货提前休市，美盘流动性极低，谨防点差扩大与假突破。',
    affectedInstruments: ALL_INSTRUMENTS,
  };
}

function buildHalfDayEarlyCloseNotice(
  slug: string,
  dateBjt: BjtDate,
  holidayZh: string,
): SessionNotice {
  const { year, month, day } = parseBjtDateParts(dateBjt);
  const equityCloseMs = nyLocalToUtcMs(year, month, day, 13, 0);
  const nqEsHaltMs = ctLocalToUtcMs(year, month, day, 12, 15);
  const gcHaltMs = ctLocalToUtcMs(year, month, day, 12, 45);
  const equityCloseBjt = formatBjtRelativeHalt(dateBjt, equityCloseMs);
  const nqEsHaltBjt = formatBjtRelativeHalt(dateBjt, nqEsHaltMs);
  const gcHaltBjt = formatBjtRelativeHalt(dateBjt, gcHaltMs);

  return {
    kind: 'early_close',
    id: `notice:${dateBjt}:${slug}`,
    dateBjt,
    stars: 4,
    titleZh: holidayZh,
    shortBadgeZh: '半日市·提前休市',
    nqEsScheduleZh: `美股 13:00 ET（${equityCloseBjt}）收盘，CME NQ/ES 12:15 CT（${nqEsHaltBjt}）提前休市`,
    gcScheduleZh: `COMEX GC 12:45 CT（${gcHaltBjt}）提前休市`,
    liquidityNoteZh: '美股半日交易且 CME/COMEX 同步提前停盘，午后流动性骤降，注意提前平仓与撤单。',
    affectedInstruments: ALL_INSTRUMENTS,
  };
}

function buildBondCloseThinNotice(
  slug: string,
  dateBjt: BjtDate,
  holidayZh: string,
): SessionNotice {
  return {
    kind: 'bond_close_thin',
    id: `notice:${dateBjt}:${slug}`,
    dateBjt,
    stars: 3,
    titleZh: holidayZh,
    shortBadgeZh: '美债休市',
    nqEsScheduleZh: '美股与 CME NQ/ES 照常开盘（无提前休市）',
    gcScheduleZh: 'COMEX GC 照常开盘，美债现券市场休市',
    liquidityNoteZh: '美债市场休市，美股与 CME 照常开盘但债市缺席导致黄金与指数波动及流动性下降。',
    affectedInstruments: ALL_INSTRUMENTS,
  };
}

function buildEuHolidayThinNotice(
  slug: string,
  dateBjt: BjtDate,
  holidayZh: string,
): SessionNotice {
  return {
    kind: 'eu_holiday_thin',
    id: `notice:${dateBjt}:${slug}`,
    dateBjt,
    stars: 3,
    titleZh: holidayZh,
    shortBadgeZh: '欧盘休市',
    nqEsScheduleZh: 'CME NQ/ES 与美股照常开盘，欧盘成交偏清淡',
    gcScheduleZh: 'COMEX GC 照常开盘，伦敦金/欧盘休市',
    liquidityNoteZh: '伦敦/欧盘休市，北京时间 15:00-20:00 欧盘时段流动性偏薄，重点看美盘。',
    affectedInstruments: ALL_INSTRUMENTS,
  };
}

function buildXmasNewYearThinNotice(dateBjt: BjtDate): SessionNotice {
  return {
    kind: 'xmas_newyear_thin',
    id: `notice:${dateBjt}:xmas-newyear-thin`,
    dateBjt,
    stars: 3,
    titleZh: '欧美圣诞—元旦跨年封盘周',
    shortBadgeZh: '跨年封盘·低流动',
    nqEsScheduleZh: '美股与 CME NQ/ES 照常开盘，欧美机构封盘成交明显萎缩',
    gcScheduleZh: 'COMEX GC 照常开盘，盘口偏薄易现无量长影线',
    liquidityNoteZh: '欧美银行与基金跨年封盘结算，流动性明显变差，易横盘磨损或假突破，宜轻仓见好就收。',
    affectedInstruments: ALL_INSTRUMENTS,
  };
}

function buildPreHolidayThinNotice(
  holidaySlug: string,
  dateBjt: BjtDate,
  holidayZh: string,
): SessionNotice {
  return {
    kind: 'pre_holiday_thin',
    id: `notice:${dateBjt}:pre-holiday-${holidaySlug}`,
    dateBjt,
    stars: 3,
    titleZh: `美股节前最后交易日（次日${holidayZh}休市）`,
    shortBadgeZh: '节前尾盘转差',
    nqEsScheduleZh: '美股与 CME NQ/ES 正常开盘，美盘中后段机构常提前离场',
    gcScheduleZh: 'COMEX GC 正常开盘，美盘尾盘流动性转差',
    liquidityNoteZh: `下一交易日为${holidayZh}美股休市，美盘中后段机构多提前平仓离场，尾盘点差易扩大，忌重仓过节。`,
    affectedInstruments: ALL_INSTRUMENTS,
  };
}

function buildMonthEndRebalanceNotice(dateBjt: BjtDate, month: number): SessionNotice {
  const isQuarterEnd = month === 3 || month === 6 || month === 9 || month === 12;
  return {
    kind: 'month_end_rebalance',
    id: `notice:${dateBjt}:month-end-rebalance`,
    dateBjt,
    stars: 3,
    titleZh: '月末/季末最后交易日（机构调仓）',
    shortBadgeZh: isQuarterEnd ? '季末调仓' : '月末调仓',
    nqEsScheduleZh: '美股与 CME NQ/ES 正常开盘，15:50 ET 尾盘常现养老金/指数再平衡资金流',
    gcScheduleZh: 'COMEX GC 正常开盘，11:00 ET 伦敦定盘前后留意突发性单边资金流',
    liquidityNoteZh: '月末/季末最后交易日，11:00 ET 伦敦定盘与 15:50 ET 美股尾盘常出现养老金/指数再平衡资金流。',
    affectedInstruments: ALL_INSTRUMENTS,
  };
}

function buildChinaHolidayGcThinNotice(
  slug: string,
  dateBjt: BjtDate,
  titleZh: string,
): SessionNotice {
  return {
    kind: 'china_holiday_gc_thin',
    id: `notice:${dateBjt}:${slug}`,
    dateBjt,
    stars: 2,
    titleZh,
    shortBadgeZh: '亚盘黄金偏薄',
    nqEsScheduleZh: '美股与 CME NQ/ES 正常交易，不受国内假期影响',
    gcScheduleZh: 'COMEX GC 照常开盘，上海黄金交易所休市',
    liquidityNoteZh: '上海黄金交易所休市，北京时间亚盘时段黄金流动性偏薄，美盘正常。',
    affectedInstruments: GC_ONLY_INSTRUMENTS,
  };
}

function buildQuadrupleWitchingNotice(dateBjt: BjtDate): SessionNotice {
  return {
    kind: 'quadruple_witching',
    id: `notice:${dateBjt}:quadruple-witching`,
    dateBjt,
    stars: 4,
    titleZh: '美股四巫日（NQ/ES 季月交割）',
    shortBadgeZh: '四巫日',
    nqEsScheduleZh: 'CME NQ/ES 正常交易，季月股指期货与期权集中到期交割',
    gcScheduleZh: 'COMEX GC 正常交易',
    liquidityNoteZh: '四巫日叠加 NQ/ES 季月交割，尾盘与开盘波动放大，需留意主力合约换月与移仓滑点。',
    affectedInstruments: INDEX_INSTRUMENTS,
  };
}

function buildDstShiftNotice(dateBjt: BjtDate, mode: 'spring' | 'fall'): SessionNotice {
  if (mode === 'spring') {
    return {
      kind: 'dst_shift',
      id: `notice:${dateBjt}:us-dst-start`,
      dateBjt,
      stars: 4,
      titleZh: '美国进入夏令时（美盘提前 1 小时）',
      shortBadgeZh: '夏令时切换',
      nqEsScheduleZh: '下周一起美股开盘提前至 21:30 BJT，CME 每日维护窗口提前 1 小时',
      gcScheduleZh: 'COMEX GC 活跃美盘及常规数据同步提前 1 小时',
      liquidityNoteZh: '美国进入夏令时，美盘常规宏观数据提前 1 小时至 20:30 BJT，美股开盘 21:30 BJT，注意调整交易与闹钟时间。',
      affectedInstruments: ALL_INSTRUMENTS,
    };
  }

  return {
    kind: 'dst_shift',
    id: `notice:${dateBjt}:us-dst-end`,
    dateBjt,
    stars: 4,
    titleZh: '美国进入冬令时（美盘延后 1 小时）',
    shortBadgeZh: '冬令时切换',
    nqEsScheduleZh: '下周一起美股开盘延后至 22:30 BJT，CME 每日维护窗口延后 1 小时',
    gcScheduleZh: 'COMEX GC 活跃美盘及常规数据同步延后 1 小时',
    liquidityNoteZh: '美国进入冬令时，美盘常规宏观数据延后 1 小时至 21:30 BJT，美股开盘 22:30 BJT，注意调整交易与闹钟时间。',
    affectedInstruments: ALL_INSTRUMENTS,
  };
}

function compareNotices(a: SessionNotice, b: SessionNotice): number {
  if (a.dateBjt !== b.dateBjt) {
    return a.dateBjt < b.dateBjt ? -1 : 1;
  }
  if (a.stars !== b.stars) {
    return b.stars - a.stars;
  }
  const priorityDiff = NOTICE_KIND_PRIORITY[b.kind] - NOTICE_KIND_PRIORITY[a.kind];
  if (priorityDiff !== 0) {
    return priorityDiff;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function getPreviousUsBusinessDay(
  targetDate: BjtDate,
  nyseHolidayDates: ReadonlySet<BjtDate>,
): BjtDate {
  let cursor = addDaysBjt(targetDate, -1);
  while (getBjtWeekday(cursor).isWeekend || nyseHolidayDates.has(cursor)) {
    cursor = addDaysBjt(cursor, -1);
  }
  return cursor;
}

export function getSessionNoticesForYear(year: number): readonly SessionNotice[] {
  const notices: SessionNotice[] = [];

  const easterSunday = getEasterSunday(year);
  const goodFriday = addDaysBjt(easterSunday, -2);
  const easterMonday = addDaysBjt(easterSunday, 1);

  const newYearsDay = observedNewYearsDay(year);
  const christmasDay = observedUsFixedHoliday(year, 12, 25);

  const mlkDay = nthWeekdayOfMonth(year, 1, 1, 3);
  const presidentsDay = nthWeekdayOfMonth(year, 2, 1, 3);
  const memorialDay = lastWeekdayOfMonth(year, 5, 1);
  const juneteenth = observedUsFixedHoliday(year, 6, 19);
  const independenceDay = observedUsFixedHoliday(year, 7, 4);
  const laborDay = nthWeekdayOfMonth(year, 9, 1, 1);
  const thanksgiving = nthWeekdayOfMonth(year, 11, 4, 4);

  const nyseHolidays: readonly NyseHolidayEntry[] = [
    { slug: 'new-years-day', dateBjt: newYearsDay, holidayZh: '美国元旦', isFullClose: true },
    { slug: 'mlk-day', dateBjt: mlkDay, holidayZh: '马丁路德金纪念日', isFullClose: false },
    { slug: 'presidents-day', dateBjt: presidentsDay, holidayZh: '美国总统日', isFullClose: false },
    { slug: 'good-friday', dateBjt: goodFriday, holidayZh: '耶稣受难日', isFullClose: true },
    { slug: 'memorial-day', dateBjt: memorialDay, holidayZh: '美国阵亡将士纪念日', isFullClose: false },
    { slug: 'juneteenth', dateBjt: juneteenth, holidayZh: '美国六月节', isFullClose: false },
    { slug: 'independence-day', dateBjt: independenceDay, holidayZh: '美国独立日', isFullClose: false },
    { slug: 'labor-day', dateBjt: laborDay, holidayZh: '美国劳工节', isFullClose: false },
    { slug: 'thanksgiving', dateBjt: thanksgiving, holidayZh: '美国感恩节', isFullClose: false },
    { slug: 'christmas-day', dateBjt: christmasDay, holidayZh: '圣诞节', isFullClose: true },
  ];

  const nyseHolidayDates = new Set<BjtDate>();
  const closedOrEarlyDates = new Set<BjtDate>();

  for (const holiday of nyseHolidays) {
    if (holiday.isFullClose) {
      notices.push(buildFullCloseNotice(holiday.slug, holiday.dateBjt, holiday.holidayZh));
    } else {
      notices.push(buildCmeHolidayEarlyHaltNotice(holiday.slug, holiday.dateBjt, holiday.holidayZh));
    }
    if (!getBjtWeekday(holiday.dateBjt).isWeekend) {
      nyseHolidayDates.add(holiday.dateBjt);
      closedOrEarlyDates.add(holiday.dateBjt);
    }
  }

  const july3 = makeBjtDate(year, 7, 3);
  if (!getBjtWeekday(july3).isWeekend && july3 !== independenceDay) {
    notices.push(buildHalfDayEarlyCloseNotice('july-4-eve', july3, '美国独立日前夕'));
    closedOrEarlyDates.add(july3);
  }

  const blackFriday = addDaysBjt(thanksgiving, 1);
  notices.push(buildHalfDayEarlyCloseNotice('black-friday', blackFriday, '感恩节次日（黑色星期五）'));
  closedOrEarlyDates.add(blackFriday);

  const christmasEve = makeBjtDate(year, 12, 24);
  if (!getBjtWeekday(christmasEve).isWeekend && christmasEve !== christmasDay) {
    notices.push(buildHalfDayEarlyCloseNotice('christmas-eve', christmasEve, '圣诞节前夕（平安夜）'));
    closedOrEarlyDates.add(christmasEve);
  }

  // Christmas - New Year thin liquidity window (Dec 23 through Jan 2 weekdays not closed/early)
  const xmasNewYearCandidates: BjtDate[] = [
    makeBjtDate(year, 1, 1),
    makeBjtDate(year, 1, 2),
  ];
  for (let day = 23; day <= 31; day += 1) {
    xmasNewYearCandidates.push(makeBjtDate(year, 12, day));
  }
  for (const candidate of xmasNewYearCandidates) {
    if (!getBjtWeekday(candidate).isWeekend && !closedOrEarlyDates.has(candidate)) {
      notices.push(buildXmasNewYearThinNotice(candidate));
    }
  }

  // Pre-holiday last US business day before a NYSE/CME holiday (skipping full/early close days)
  const preHolidayTargets: NyseHolidayEntry[] = nyseHolidays.filter(
    (holiday) => !getBjtWeekday(holiday.dateBjt).isWeekend,
  );
  const nextNewYearsDay = observedNewYearsDay(year + 1);
  if (!getBjtWeekday(nextNewYearsDay).isWeekend) {
    preHolidayTargets.push({
      slug: 'new-years-day',
      dateBjt: nextNewYearsDay,
      holidayZh: '美国元旦',
      isFullClose: true,
    });
  }
  for (const holiday of preHolidayTargets) {
    const prevBusinessDay = getPreviousUsBusinessDay(holiday.dateBjt, nyseHolidayDates);
    if (
      parseBjtDateParts(prevBusinessDay).year === year &&
      !closedOrEarlyDates.has(prevBusinessDay)
    ) {
      notices.push(buildPreHolidayThinNotice(holiday.slug, prevBusinessDay, holiday.holidayZh));
    }
  }

  // Month-end / quarter-end institutional rebalancing on last US business day of each month
  for (let month = 1; month <= 12; month += 1) {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let day = daysInMonth; day >= 1; day -= 1) {
      const candidate = makeBjtDate(year, month, day);
      if (!getBjtWeekday(candidate).isWeekend && !nyseHolidayDates.has(candidate)) {
        notices.push(buildMonthEndRebalanceNotice(candidate, month));
        break;
      }
    }
  }

  const columbusDay = nthWeekdayOfMonth(year, 10, 1, 2);
  const veteransDay = observedUsFixedHoliday(year, 11, 11);
  notices.push(buildBondCloseThinNotice('columbus-day', columbusDay, '美国哥伦布日'));
  notices.push(buildBondCloseThinNotice('veterans-day', veteransDay, '美国退伍军人节'));

  const ukEarlyMay = nthWeekdayOfMonth(year, 5, 1, 1);
  const ukSpringBank = lastWeekdayOfMonth(year, 5, 1);
  const ukSummerBank = lastWeekdayOfMonth(year, 8, 1);
  const ukBoxingDay = observedUkBoxingDay(year);

  notices.push(buildEuHolidayThinNotice('easter-monday', easterMonday, '复活节星期一'));
  notices.push(buildEuHolidayThinNotice('uk-early-may-bank', ukEarlyMay, '英国五月初银行假日'));
  notices.push(buildEuHolidayThinNotice('uk-spring-bank', ukSpringBank, '英国春季银行假日'));
  notices.push(buildEuHolidayThinNotice('uk-summer-bank', ukSummerBank, '英国夏季银行假日'));
  notices.push(buildEuHolidayThinNotice('uk-boxing-day', ukBoxingDay, '英国节礼日'));

  // China Spring Festival (CNY Eve through Day 6 weekdays) & National Day (Oct 1-7 weekdays)
  const cnyDay1 = CNY_DAY1_BY_YEAR[year];
  if (cnyDay1 !== undefined) {
    for (let offset = -1; offset <= 5; offset += 1) {
      const dateBjt = addDaysBjt(cnyDay1, offset);
      if (parseBjtDateParts(dateBjt).year === year && !getBjtWeekday(dateBjt).isWeekend) {
        notices.push(
          buildChinaHolidayGcThinNotice(
            'china-spring-festival',
            dateBjt,
            '中国春节长假（上金所休市）',
          ),
        );
      }
    }
  }
  for (let day = 1; day <= 7; day += 1) {
    const dateBjt = makeBjtDate(year, 10, day);
    if (!getBjtWeekday(dateBjt).isWeekend) {
      notices.push(
        buildChinaHolidayGcThinNotice(
          'china-national-day',
          dateBjt,
          '中国国庆长假（上金所休市）',
        ),
      );
    }
  }

  const quarterMonths: readonly number[] = [3, 6, 9, 12];
  for (const quarterMonth of quarterMonths) {
    const witchingDate = nthWeekdayOfMonth(year, quarterMonth, 5, 3);
    notices.push(buildQuadrupleWitchingNotice(witchingDate));
  }

  const dstSpring = nthWeekdayOfMonth(year, 3, 0, 2);
  const dstFall = nthWeekdayOfMonth(year, 11, 0, 1);
  notices.push(buildDstShiftNotice(dstSpring, 'spring'));
  notices.push(buildDstShiftNotice(dstFall, 'fall'));

  notices.sort(compareNotices);
  return notices;
}

export function getSessionNoticesInRange(
  startBjt: BjtDate,
  endBjt: BjtDate,
): readonly SessionNotice[] {
  if (endBjt < startBjt) {
    return [];
  }
  const startYear = parseBjtDateParts(startBjt).year;
  const endYear = parseBjtDateParts(endBjt).year;

  const result: SessionNotice[] = [];
  for (let year = startYear; year <= endYear; year += 1) {
    for (const notice of getSessionNoticesForYear(year)) {
      if (notice.dateBjt >= startBjt && notice.dateBjt <= endBjt) {
        result.push(notice);
      }
    }
  }

  result.sort(compareNotices);
  return result;
}

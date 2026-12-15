import {
  toBjtDate,
  toBjtTime,
  type BjtDate,
  type BjtTime,
} from './types.ts';

export const BJT_OFFSET_MS = 8 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface BjtDateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export interface BjtWeekdayInfo {
  readonly index: WeekdayIndex;
  readonly zh: string;
  readonly isWeekend: boolean;
}

export interface BjtClockParts {
  readonly dateBjt: BjtDate;
  readonly timeBjt: BjtTime;
  readonly hour: number;
  readonly minute: number;
  readonly minutesSinceMidnight: number;
}

const WEEKDAY_TABLE: Readonly<Record<WeekdayIndex, BjtWeekdayInfo>> = {
  0: { index: 0, zh: '周日', isWeekend: true },
  1: { index: 1, zh: '周一', isWeekend: false },
  2: { index: 2, zh: '周二', isWeekend: false },
  3: { index: 3, zh: '周三', isWeekend: false },
  4: { index: 4, zh: '周四', isWeekend: false },
  5: { index: 5, zh: '周五', isWeekend: false },
  6: { index: 6, zh: '周六', isWeekend: true },
};

const FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function getZoneFormatter(timeZone: string): Intl.DateTimeFormat {
  const existing = FORMATTER_CACHE.get(timeZone);
  if (existing !== undefined) {
    return existing;
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  FORMATTER_CACHE.set(timeZone, formatter);
  return formatter;
}

function isWeekdayIndex(value: number): value is WeekdayIndex {
  return value >= 0 && value <= 6 && Number.isInteger(value);
}

export function makeBjtDate(year: number, month: number, day: number): BjtDate {
  return toBjtDate(`${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`);
}

export function parseBjtDateParts(dateBjt: BjtDate): BjtDateParts {
  const year = Number.parseInt(dateBjt.slice(0, 4), 10);
  const month = Number.parseInt(dateBjt.slice(5, 7), 10);
  const day = Number.parseInt(dateBjt.slice(8, 10), 10);
  return { year, month, day };
}

export function formatBjtDate(utcMs: number): BjtDate {
  const shifted = new Date(utcMs + BJT_OFFSET_MS);
  return makeBjtDate(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

export function formatBjtTime(utcMs: number): BjtTime {
  const shifted = new Date(utcMs + BJT_OFFSET_MS);
  return toBjtTime(`${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`);
}

export function formatBjtDateTime(utcMs: number): string {
  return `${formatBjtDate(utcMs)} ${formatBjtTime(utcMs)}`;
}

export function formatNyTime(utcMs: number): string {
  const parts = getZoneFormatter('America/New_York').formatToParts(new Date(utcMs));
  let hour = 0;
  let minute = 0;

  for (const part of parts) {
    if (part.type === 'hour') {
      const parsed = Number.parseInt(part.value, 10);
      hour = parsed === 24 ? 0 : parsed;
    } else if (part.type === 'minute') {
      minute = Number.parseInt(part.value, 10);
    }
  }

  return `${pad2(hour)}:${pad2(minute)}`;
}

export function getBjtClockParts(utcMs: number): BjtClockParts {
  const shifted = new Date(utcMs + BJT_OFFSET_MS);
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  return {
    dateBjt: makeBjtDate(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth() + 1,
      shifted.getUTCDate(),
    ),
    timeBjt: toBjtTime(`${pad2(hour)}:${pad2(minute)}`),
    hour,
    minute,
    minutesSinceMidnight: hour * 60 + minute,
  };
}

export function getBjtWeekday(dateBjt: BjtDate): BjtWeekdayInfo {
  const { year, month, day } = parseBjtDateParts(dateBjt);
  const dayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (!isWeekdayIndex(dayIndex)) {
    throw new Error(`Invalid weekday index ${String(dayIndex)} for ${dateBjt}`);
  }
  return WEEKDAY_TABLE[dayIndex];
}

export function addDaysBjt(dateBjt: BjtDate, deltaDays: number): BjtDate {
  const { year, month, day } = parseBjtDateParts(dateBjt);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return makeBjtDate(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

export function diffDaysBjt(fromBjt: BjtDate, toBjt: BjtDate): number {
  const from = parseBjtDateParts(fromBjt);
  const to = parseBjtDateParts(toBjt);
  const fromUtc = Date.UTC(from.year, from.month - 1, from.day);
  const toUtc = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toUtc - fromUtc) / DAY_MS);
}

export function bjtDateTimeToUtcMs(dateBjt: BjtDate, hour: number, minute: number): number {
  const { year, month, day } = parseBjtDateParts(dateBjt);
  return Date.UTC(year, month - 1, day, hour, minute, 0, 0) - BJT_OFFSET_MS;
}

function readZonedAsUtcMs(timeZone: string, utcMs: number): number {
  const parts = getZoneFormatter(timeZone).formatToParts(new Date(utcMs));
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number.parseInt(part.value, 10);
        break;
      case 'month':
        month = Number.parseInt(part.value, 10);
        break;
      case 'day':
        day = Number.parseInt(part.value, 10);
        break;
      case 'hour': {
        const parsed = Number.parseInt(part.value, 10);
        hour = parsed === 24 ? 0 : parsed;
        break;
      }
      case 'minute':
        minute = Number.parseInt(part.value, 10);
        break;
      case 'second':
        second = Number.parseInt(part.value, 10);
        break;
      default:
        break;
    }
  }

  return Date.UTC(year, month - 1, day, hour, minute, second, 0);
}

function zonedLocalToUtcMs(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = targetAsUtc;

  for (let i = 0; i < 4; i += 1) {
    const zonedAsUtc = readZonedAsUtcMs(timeZone, guess);
    const offsetMs = zonedAsUtc - guess;
    const nextGuess = targetAsUtc - offsetMs;
    if (nextGuess === guess) {
      return nextGuess;
    }
    guess = nextGuess;
  }

  return guess;
}

export function nyLocalToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  return zonedLocalToUtcMs('America/New_York', year, month, day, hour, minute);
}

export function ctLocalToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  return zonedLocalToUtcMs('America/Chicago', year, month, day, hour, minute);
}

export function formatBjtRelativeHalt(baseDateBjt: BjtDate, haltUtcMs: number): string {
  const haltDate = formatBjtDate(haltUtcMs);
  const haltTime = formatBjtTime(haltUtcMs);
  const dayDelta = diffDaysBjt(baseDateBjt, haltDate);
  if (dayDelta === 0) {
    return `当日 ${haltTime} BJT`;
  }
  if (dayDelta === 1) {
    return `次日 ${haltTime} BJT`;
  }
  return `${haltDate} ${haltTime} BJT`;
}

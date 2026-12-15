import { addDaysBjt, DAY_MS, getBjtClockParts } from './time.ts';
import {
  toAlertKey,
  toUtcIsoString,
  type AlertKey,
  type DeliveryLedger,
  type FeedSnapshot,
  type MacroEvent,
  type PendingDispatch,
  type SchedulerConfig,
  type UtcIsoString,
} from './types.ts';

export const DEFAULT_SCHEDULER_CONFIG: SchedulerConfig = {
  morningHourBjt: 8,
  morningWindowMinutes: 35,
  preAlertMinMinutes: 45,
  preAlertMaxMinutes: 65,
  minPreAlertStars: 3,
  sendOnWeekends: false,
};

export interface PlanDispatchesParams {
  readonly nowMs: number;
  readonly snapshot: FeedSnapshot;
  readonly ledger: DeliveryLedger;
  readonly config?: SchedulerConfig;
}

export function createEmptyLedger(): DeliveryLedger {
  return {
    version: 1,
    sent: {},
  };
}

function buildMorningAlertKey(dateBjt: string): AlertKey {
  return toAlertKey(`morning:${dateBjt}`);
}

function buildPreAlertKey(utcMs: number, currency: string): AlertKey {
  const minuteIso = `${toUtcIsoString(utcMs).slice(0, 16)}Z`;
  return toAlertKey(`pre60:${minuteIso}:${currency}`);
}

export function planPendingDispatches(
  params: PlanDispatchesParams,
): readonly PendingDispatch[] {
  const config = params.config ?? DEFAULT_SCHEDULER_CONFIG;
  const clock = getBjtClockParts(params.nowMs);
  const dispatches: PendingDispatch[] = [];

  // 1. Morning briefing within [morningHourBjt:00, morningHourBjt:00 + morningWindowMinutes)
  const morningStartMinutes = config.morningHourBjt * 60;
  const morningEndMinutes = morningStartMinutes + config.morningWindowMinutes;
  const insideMorningWindow =
    clock.minutesSinceMidnight >= morningStartMinutes &&
    clock.minutesSinceMidnight < morningEndMinutes;

  if (insideMorningWindow) {
    const todayBriefing = params.snapshot.days.find((day) => day.dateBjt === clock.dateBjt);
    if (todayBriefing !== undefined) {
      const hasDstShift = todayBriefing.notices.some((notice) => notice.kind === 'dst_shift');
      const allowToday = !todayBriefing.isWeekend || config.sendOnWeekends || hasDstShift;
      const alertKey = buildMorningAlertKey(todayBriefing.dateBjt);

      if (allowToday && !Object.hasOwn(params.ledger.sent, alertKey)) {
        const horizonEnd = addDaysBjt(todayBriefing.dateBjt, 7);
        const upcomingNotices = params.snapshot.upcomingNotices.filter(
          (notice) => notice.dateBjt > todayBriefing.dateBjt && notice.dateBjt <= horizonEnd,
        );

        dispatches.push({
          kind: 'morning_brief',
          alertKey,
          dateBjt: todayBriefing.dateBjt,
          briefing: todayBriefing,
          upcomingNotices,
          marketVolatility: params.snapshot.marketVolatility,
        });
      }
    }
  }

  // 2. T-60min pre-event cluster alerts across all days (handles BJT midnight rollover cleanly)
  for (const day of params.snapshot.days) {
    const eventsById = new Map<string, MacroEvent>();
    for (const event of day.events) {
      eventsById.set(event.id, event);
    }

    for (const cluster of day.clusters) {
      if (cluster.maxStars < config.minPreAlertStars) {
        continue;
      }

      const exactMinutesUntil = (cluster.utcMs - params.nowMs) / 60_000;
      if (
        exactMinutesUntil < config.preAlertMinMinutes ||
        exactMinutesUntil > config.preAlertMaxMinutes
      ) {
        continue;
      }

      const alertKey = buildPreAlertKey(cluster.utcMs, cluster.currency);
      if (Object.hasOwn(params.ledger.sent, alertKey)) {
        continue;
      }

      const clusterEvents: MacroEvent[] = [];
      for (const id of cluster.eventIds) {
        const found = eventsById.get(id);
        if (found !== undefined) {
          clusterEvents.push(found);
        }
      }

      dispatches.push({
        kind: 'pre_event_60m',
        alertKey,
        cluster,
        events: clusterEvents,
        minutesUntil: Math.round(exactMinutesUntil),
        dayNotices: day.notices,
      });
    }
  }

  return dispatches;
}

export function markDispatched(
  ledger: DeliveryLedger,
  alertKey: AlertKey,
  sentAtUtc: UtcIsoString,
): DeliveryLedger {
  return {
    version: 1,
    sent: {
      ...ledger.sent,
      [alertKey]: sentAtUtc,
    },
  };
}

export function pruneOldLedgerEntries(
  ledger: DeliveryLedger,
  nowMs: number,
  retentionDays = 14,
): DeliveryLedger {
  const cutoffMs = nowMs - retentionDays * DAY_MS;
  const kept: Record<string, string> = {};

  for (const [key, sentAtUtc] of Object.entries(ledger.sent)) {
    const parsedMs = Date.parse(sentAtUtc);
    if (!Number.isNaN(parsedMs) && parsedMs >= cutoffMs) {
      kept[key] = sentAtUtc;
    }
  }

  return {
    version: 1,
    sent: kept,
  };
}

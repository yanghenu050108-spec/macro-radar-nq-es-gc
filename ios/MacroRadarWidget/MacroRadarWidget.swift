import WidgetKit
import SwiftUI

// MARK: - Timeline Entry

struct MacroRadarEntry: TimelineEntry {
    let date: Date
    let snapshot: FeedSnapshot
    let minStars: Int
    let isPlaceholder: Bool

    var activeBriefing: DayBriefing? {
        snapshot.activeBriefing(at: date)
    }

    var todayBriefing: DayBriefing? {
        snapshot.todayBriefing(at: date)
    }
}

// MARK: - Timeline Provider

struct MacroRadarTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> MacroRadarEntry {
        MacroRadarEntry(
            date: Date(),
            snapshot: FeedSnapshot.placeholder,
            minStars: 3,
            isPlaceholder: true
        )
    }

    func getSnapshot(in context: Context, completion: @escaping (MacroRadarEntry) -> Void) {
        let now = Date()
        let minStars = SnapshotStore.loadMinStars()
        if let cached = SnapshotStore.loadCachedSnapshot() {
            completion(MacroRadarEntry(date: now, snapshot: cached, minStars: minStars, isPlaceholder: false))
        } else {
            completion(MacroRadarEntry(date: now, snapshot: FeedSnapshot.makePlaceholder(referenceDate: now), minStars: minStars, isPlaceholder: true))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<MacroRadarEntry>) -> Void) {
        Task {
            let now = Date()
            let minStars = SnapshotStore.loadMinStars()

            let resolvedSnapshot: FeedSnapshot
            let isPlaceholder: Bool

            if !SnapshotStore.loadConfiguredURLString().isEmpty,
               let fresh = try? await SnapshotStore.fetchLatest(reloadWidgets: false) {
                resolvedSnapshot = fresh
                isPlaceholder = false
            } else if let cached = SnapshotStore.loadCachedSnapshot() {
                resolvedSnapshot = cached
                isPlaceholder = false
            } else {
                resolvedSnapshot = FeedSnapshot.makePlaceholder(referenceDate: now)
                isPlaceholder = true
            }

            let entryDates = Self.buildTimelineDates(for: resolvedSnapshot, startingAt: now)
            let entries = entryDates.map { entryDate in
                MacroRadarEntry(
                    date: entryDate,
                    snapshot: resolvedSnapshot,
                    minStars: minStars,
                    isPlaceholder: isPlaceholder
                )
            }

            let nextReload = now.addingTimeInterval(30 * 60)
            completion(Timeline(entries: entries, policy: .after(nextReload)))
        }
    }

    private static func buildTimelineDates(for snapshot: FeedSnapshot, startingAt now: Date) -> [Date] {
        let midnightBjt = MacroCalendar.nextBjtMidnight(after: now)
        var candidates: [Date] = [now]

        if let today = snapshot.todayBriefing(at: now) {
            let clusterTransitionDates = today.clusters
                .map { $0.eventDate.addingTimeInterval(60) }
                .filter { $0 > now && $0 < midnightBjt }
            candidates.append(contentsOf: clusterTransitionDates)

            let eventTransitionDates = today.events
                .map { $0.eventDate.addingTimeInterval(60) }
                .filter { $0 > now && $0 < midnightBjt }
            candidates.append(contentsOf: eventTransitionDates)
        }

        candidates.append(midnightBjt)
        candidates.sort()

        var deduplicated: [Date] = []
        for candidate in candidates {
            if let last = deduplicated.last, candidate.timeIntervalSince(last) < 30 {
                continue
            }
            deduplicated.append(candidate)
            if deduplicated.count >= 16 {
                break
            }
        }
        return deduplicated.isEmpty ? [now] : deduplicated
    }
}

// MARK: - Widget Definition

struct MacroRadarWidget: Widget {
    let kind: String = "MacroRadarWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: MacroRadarTimelineProvider()) { entry in
            MacroRadarWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("宏观雷达")
        .description("NQ / ES / GC 北京时间高危宏观催化、实时倒计时与 CME 休市提醒")
        .supportedFamilies([
            .accessoryRectangular,
            .accessoryCircular,
            .accessoryInline,
            .systemSmall,
            .systemMedium,
            .systemLarge
        ])
    }
}

// MARK: - Entry Router View

struct MacroRadarWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: MacroRadarEntry

    var body: some View {
        Group {
            switch family {
            case .accessoryRectangular:
                AccessoryRectangularWidgetView(entry: entry)
            case .accessoryCircular:
                AccessoryCircularWidgetView(entry: entry)
            case .accessoryInline:
                AccessoryInlineWidgetView(entry: entry)
            case .systemSmall:
                SystemSmallWidgetView(entry: entry)
            case .systemMedium:
                SystemMediumWidgetView(entry: entry)
            case .systemLarge:
                SystemLargeWidgetView(entry: entry)
            @unknown default:
                SystemSmallWidgetView(entry: entry)
            }
        }
        .containerBackground(for: .widget) {
            switch family {
            case .accessoryRectangular, .accessoryCircular, .accessoryInline:
                Color.clear
            default:
                LinearGradient(
                    colors: [
                        RadarPalette.background,
                        Color(red: 0.055, green: 0.070, blue: 0.105)
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            }
        }
        .widgetURL(URL(string: "macroradar://today"))
    }
}

// MARK: - 1. Lock Screen Rectangular (.accessoryRectangular)

private struct AccessoryRectangularWidgetView: View {
    let entry: MacroRadarEntry

    var body: some View {
        let day = entry.activeBriefing
        let notice = day?.primaryNotice
        let clusters = day?.prioritizedClusters(at: entry.date, minStars: entry.minStars, limit: 2) ?? []

        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Text("MACRO RADAR")
                    .font(.system(size: 10, weight: .heavy, design: .monospaced))
                Text("·")
                    .font(.system(size: 10, weight: .bold))
                Text(day?.rectangularHeaderTag ?? "平稳")
                    .font(.system(size: 10, weight: .heavy))
                Spacer(minLength: 0)
            }
            .widgetAccentable()

            if let notice, notice.kind.isMarketHoursDisruption {
                Text("⚠ \(notice.shortBadgeZh) \(notice.nqEsScheduleZh)")
                    .font(.system(size: 11, weight: .bold))
                    .lineLimit(1)

                if let nextCluster = clusters.first {
                    AccessoryClusterLine(cluster: nextCluster, now: entry.date)
                } else {
                    Text("GC: \(notice.gcScheduleZh)")
                        .font(.system(size: 10, weight: .medium))
                        .opacity(0.85)
                        .lineLimit(1)
                }
            } else if clusters.isEmpty {
                Text(day?.sessionStatusZh ?? "今日无高危宏观数据")
                    .font(.system(size: 11, weight: .semibold))
                    .lineLimit(2)
            } else {
                ForEach(clusters.prefix(2)) { cluster in
                    AccessoryClusterLine(cluster: cluster, now: entry.date)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

private struct AccessoryClusterLine: View {
    let cluster: EventCluster
    let now: Date

    private var trailingBadgeText: String {
        let starTag = StarFormatter.numericBadge(cluster.maxStars)
        if let mult = cluster.maxMultAvg, mult >= 2.0 {
            return "\(starTag)·\(VolatilityMultiplier.format(mult))"
        }
        return starTag
    }

    var body: some View {
        let passed = cluster.isPassed(at: now)
        HStack(spacing: 4) {
            Text(cluster.timeBjt)
                .font(.system(size: 11, weight: .bold, design: .monospaced))
            Text(cluster.compactTitleZh)
                .font(.system(size: 11, weight: .semibold))
                .lineLimit(1)
            Spacer(minLength: 2)
            Text(trailingBadgeText)
                .font(.system(size: 10, weight: .bold, design: .monospaced))
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
        }
        .opacity(passed ? 0.55 : 1.0)
    }
}

// MARK: - 2. Lock Screen Circular (.accessoryCircular)

private struct AccessoryCircularWidgetView: View {
    let entry: MacroRadarEntry

    var body: some View {
        let day = entry.activeBriefing
        let badge = day?.circularBadgeText ?? "平稳"
        let upcomingCount = (day?.filteredClusters(minStars: entry.minStars) ?? [])
            .filter { !$0.isPassed(at: entry.date) }
            .count
        let isDisrupted = day?.primaryNotice?.kind.isMarketHoursDisruption == true

        ZStack {
            AccessoryWidgetBackground()
            Circle()
                .strokeBorder(lineWidth: 2.2)
                .opacity(0.45)
                .widgetAccentable()

            VStack(spacing: 1) {
                Text(badge)
                    .font(.system(size: badge.count > 2 ? 13 : 16, weight: .heavy, design: .rounded))
                    .minimumScaleFactor(0.75)
                    .lineLimit(1)
                    .widgetAccentable()

                Text(isDisrupted ? "CME" : "\(upcomingCount)项")
                    .font(.system(size: 9, weight: .semibold, design: .monospaced))
                    .opacity(0.82)
            }
        }
    }
}

// MARK: - 3. Lock Screen Inline (.accessoryInline)

private struct AccessoryInlineWidgetView: View {
    let entry: MacroRadarEntry

    var body: some View {
        let day = entry.activeBriefing
        if let notice = day?.primaryNotice, notice.kind.isMarketHoursDisruption {
            Label("\(notice.titleZh) · \(notice.shortBadgeZh)", systemImage: "exclamationmark.triangle.fill")
        } else if let nextCluster = entry.snapshot.nextUpcomingCluster(after: entry.date, minStars: entry.minStars)
            ?? entry.snapshot.nextUpcomingCluster(after: entry.date, minStars: 1) {
            let todayKey = MacroCalendar.bjtDateString(from: entry.date)
            let prefix = nextCluster.dateBjt == todayKey ? nextCluster.timeBjt : "\(MacroCalendar.shortDateLabel(nextCluster.dateBjt)) \(nextCluster.timeBjt)"
            Label(
                "\(prefix) \(nextCluster.compactTitleZh) \(StarFormatter.filledOnly(nextCluster.maxStars))",
                systemImage: "dot.radiowaves.left.and.right"
            )
        } else {
            Label(day?.sessionStatusZh ?? "今日平稳 · NQ/ES/GC正常", systemImage: "checkmark.shield")
        }
    }
}

// MARK: - 4. Home Screen Small (.systemSmall)

private struct SystemSmallWidgetView: View {
    let entry: MacroRadarEntry

    var body: some View {
        let day = entry.activeBriefing
        let riskColor = RadarPalette.color(for: day?.riskLevel ?? .calm)
        let clusters = day?.prioritizedClusters(at: entry.date, minStars: entry.minStars, limit: 2) ?? []

        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center, spacing: 4) {
                Text(day.map { "\(MacroCalendar.shortDateLabel($0.dateBjt)) \($0.weekdayZh)" } ?? "今日雷达")
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .foregroundStyle(RadarPalette.secondaryText)
                    .lineLimit(1)
                Spacer(minLength: 2)
                Text(day?.rectangularHeaderTag ?? "平稳")
                    .font(.system(size: 10, weight: .heavy))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(riskColor.opacity(0.24))
                    .foregroundStyle(riskColor)
                    .clipShape(Capsule())
            }

            if let notice = day?.primaryNotice {
                let noticeColor = RadarPalette.color(for: notice.kind)
                HStack(spacing: 4) {
                    Image(systemName: notice.kind.sfSymbol)
                        .font(.system(size: 9, weight: .bold))
                    Text(notice.shortBadgeZh)
                        .font(.system(size: 10, weight: .bold))
                        .lineLimit(1)
                }
                .foregroundStyle(noticeColor)
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(noticeColor.opacity(0.16))
                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            } else {
                Text(day?.sessionStatusZh ?? "CME 常规交易")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(RadarPalette.mutedText)
                    .lineLimit(1)
            }

            Spacer(minLength: 2)

            if clusters.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text("无高危催化")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(.white)
                    Text("关注盘面结构与流动性")
                        .font(.system(size: 10))
                        .foregroundStyle(RadarPalette.mutedText)
                }
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(clusters.prefix(2)) { cluster in
                        let passed = cluster.isPassed(at: entry.date)
                        let starColor = RadarPalette.color(forStars: cluster.maxStars)
                        VStack(alignment: .leading, spacing: 1) {
                            HStack(spacing: 4) {
                                Text(cluster.timeBjt)
                                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                                    .foregroundStyle(passed ? RadarPalette.mutedText : .white)
                                Text(StarFormatter.filledOnly(cluster.maxStars))
                                    .font(.system(size: 9, weight: .bold))
                                    .foregroundStyle(passed ? starColor.opacity(0.5) : starColor)
                                Spacer(minLength: 0)
                            }
                            Text(cluster.compactTitleZh)
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(passed ? RadarPalette.mutedText : .white)
                                .lineLimit(1)
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - 5. Home Screen Medium (.systemMedium)

private struct SystemMediumWidgetView: View {
    let entry: MacroRadarEntry

    var body: some View {
        let day = entry.activeBriefing
        let riskColor = RadarPalette.color(for: day?.riskLevel ?? .calm)
        let events = day?.prioritizedEvents(at: entry.date, minStars: entry.minStars, limit: 3) ?? []

        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 6) {
                Text("MACRO RADAR")
                    .font(.system(size: 10, weight: .heavy, design: .monospaced))
                    .foregroundStyle(RadarPalette.warningAmber)

                if let day {
                    Text("\(MacroCalendar.shortDateLabel(day.dateBjt)) \(day.weekdayZh)")
                        .font(.system(size: 11, weight: .bold, design: .monospaced))
                        .foregroundStyle(.white)
                }

                Spacer()

                Text(day?.riskBadgeZh ?? "平静")
                    .font(.system(size: 10, weight: .bold))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(riskColor.opacity(0.22))
                    .foregroundStyle(riskColor)
                    .clipShape(Capsule())
            }

            if let notice = day?.primaryNotice {
                let noticeColor = RadarPalette.color(for: notice.kind)
                HStack(spacing: 5) {
                    Image(systemName: notice.kind.sfSymbol)
                        .font(.system(size: 10, weight: .bold))
                    Text("\(notice.shortBadgeZh)：\(notice.nqEsScheduleZh)")
                        .font(.system(size: 10, weight: .bold))
                        .lineLimit(1)
                    Spacer(minLength: 0)
                }
                .foregroundStyle(noticeColor)
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(noticeColor.opacity(0.16))
                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            }

            if events.isEmpty {
                Spacer(minLength: 2)
                VStack(alignment: .leading, spacing: 3) {
                    Text(day?.sessionStatusZh ?? "今日宏观日程清淡")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(.white)
                    Text("NQ / ES / GC 无 ≥\(entry.minStars)★ 高危数据发布")
                        .font(.system(size: 11))
                        .foregroundStyle(RadarPalette.mutedText)
                }
                Spacer(minLength: 2)
            } else {
                VStack(spacing: 5) {
                    ForEach(events.prefix(day?.primaryNotice != nil ? 2 : 3)) { event in
                        WidgetEventRow(event: event, now: entry.date)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - 6. Home Screen Large (.systemLarge)

private struct SystemLargeWidgetView: View {
    let entry: MacroRadarEntry

    var body: some View {
        let day = entry.activeBriefing
        let riskColor = RadarPalette.color(for: day?.riskLevel ?? .calm)
        let events = day?.prioritizedEvents(at: entry.date, minStars: entry.minStars, limit: 5) ?? []
        let upcomingNotices = entry.snapshot.upcomingSessionNotices(from: entry.date)
        let nextCluster = entry.snapshot.nextUpcomingCluster(after: entry.date, minStars: entry.minStars)
            ?? entry.snapshot.nextUpcomingCluster(after: entry.date, minStars: 1)
        let volatility = entry.snapshot.marketVolatility
        let cboeStripText = volatility?.compactStripText

        VStack(alignment: .leading, spacing: 8) {
            // Header
            HStack(alignment: .center, spacing: 6) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text("MACRO RADAR")
                            .font(.system(size: 11, weight: .heavy, design: .monospaced))
                            .foregroundStyle(RadarPalette.warningAmber)
                        if let day {
                            Text("\(day.dateBjt) \(day.weekdayZh)")
                                .font(.system(size: 11, weight: .bold, design: .monospaced))
                                .foregroundStyle(.white)
                        }
                    }
                    Text(day?.sessionStatusZh ?? "CME 常规交易")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(RadarPalette.mutedText)
                        .lineLimit(1)
                }

                Spacer()

                Text(day?.riskBadgeZh ?? "平静")
                    .font(.system(size: 10, weight: .bold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(riskColor.opacity(0.22))
                    .foregroundStyle(riskColor)
                    .clipShape(Capsule())
            }

            // Countdown Strip
            if let nextCluster {
                let starColor = RadarPalette.color(forStars: nextCluster.maxStars)
                HStack(spacing: 6) {
                    Image(systemName: "timer")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(starColor)
                    Text("下个催化：\(nextCluster.timeBjt) \(nextCluster.compactTitleZh) · 剩 \(MacroCalendar.countdownString(to: nextCluster.eventDate, from: entry.date))")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(starColor.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            // Today Notice Card
            if let notice = day?.primaryNotice {
                let noticeColor = RadarPalette.color(for: notice.kind)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 5) {
                        Image(systemName: notice.kind.sfSymbol)
                            .font(.system(size: 10, weight: .bold))
                        Text("\(notice.shortBadgeZh) · \(notice.titleZh)")
                            .font(.system(size: 10, weight: .bold))
                            .lineLimit(1)
                    }
                    .foregroundStyle(noticeColor)
                    Text("NQ/ES: \(notice.nqEsScheduleZh) | GC: \(notice.gcScheduleZh)")
                        .font(.system(size: 9, weight: .medium))
                        .foregroundStyle(RadarPalette.secondaryText)
                        .lineLimit(1)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(noticeColor.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            // Today Schedule
            VStack(alignment: .leading, spacing: 5) {
                Text("今日北京时间日程")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(RadarPalette.mutedText)

                if events.isEmpty {
                    Text("今日无 ≥\(entry.minStars)★ 宏观数据，专注盘面与风控。")
                        .font(.system(size: 11))
                        .foregroundStyle(RadarPalette.secondaryText)
                        .padding(.vertical, 6)
                } else {
                    let noticeOffset = day?.primaryNotice != nil ? 1 : 0
                    let cboeOffset = cboeStripText != nil ? 1 : 0
                    let maxRows = max(3, 5 - noticeOffset - cboeOffset)
                    ForEach(events.prefix(maxRows)) { event in
                        WidgetEventRow(event: event, now: entry.date)
                    }
                }
            }

            Spacer(minLength: 2)

            // Compact 1-line CBOE Volatility Strip
            if let volatility, let cboeStripText {
                HStack(spacing: 5) {
                    Image(systemName: "thermometer.medium")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(
                            volatility.isTermStructureInverted
                                ? RadarPalette.dangerRed
                                : RadarPalette.warningAmber
                        )

                    Text(cboeStripText)
                        .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                        .foregroundStyle(RadarPalette.secondaryText)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)

                    Spacer(minLength: 2)

                    if volatility.isTermStructureInverted {
                        Text("倒挂")
                            .font(.system(size: 8.5, weight: .heavy))
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(RadarPalette.dangerRed)
                            .foregroundStyle(.white)
                            .clipShape(Capsule())
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                    }
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4.5)
                .background(
                    volatility.isTermStructureInverted
                        ? RadarPalette.dangerRed.opacity(0.14)
                        : RadarPalette.cardSurface.opacity(0.92)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .stroke(
                            volatility.isTermStructureInverted
                                ? RadarPalette.dangerRed.opacity(0.45)
                                : RadarPalette.hairline,
                            lineWidth: 0.8
                        )
                )
                .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
            }

            // Upcoming Holiday / Early Close Radar Footer
            VStack(alignment: .leading, spacing: 4) {
                Divider()
                    .overlay(RadarPalette.hairline)

                HStack(spacing: 4) {
                    Image(systemName: "calendar")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(RadarPalette.warningAmber)
                    Text("近期休市 / 提前收盘雷达")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(RadarPalette.secondaryText)
                    Spacer()
                }

                if upcomingNotices.isEmpty {
                    Text("未来 30 天无 CME 特殊休市安排")
                        .font(.system(size: 10))
                        .foregroundStyle(RadarPalette.mutedText)
                } else {
                    ForEach(upcomingNotices.prefix(2)) { notice in
                        let noticeColor = RadarPalette.color(for: notice.kind)
                        HStack(spacing: 6) {
                            Text(MacroCalendar.shortDateLabel(notice.dateBjt))
                                .font(.system(size: 10, weight: .bold, design: .monospaced))
                                .foregroundStyle(.white)
                            Text(notice.shortBadgeZh)
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(noticeColor)
                            Text(notice.titleZh)
                                .font(.system(size: 10))
                                .foregroundStyle(RadarPalette.secondaryText)
                                .lineLimit(1)
                            Spacer(minLength: 0)
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Shared Widget Event Row

private struct WidgetEventRow: View {
    let event: MacroEvent
    let now: Date

    var body: some View {
        let passed = event.isPassed(at: now)
        let starColor = RadarPalette.color(forStars: event.stars)

        HStack(alignment: .center, spacing: 5) {
            Text(event.timeBjt)
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .foregroundStyle(passed ? RadarPalette.mutedText : .white)
                .frame(width: 38, alignment: .leading)

            Text(StarFormatter.numericBadge(event.stars))
                .font(.system(size: 9, weight: .heavy))
                .padding(.horizontal, 4)
                .padding(.vertical, 1.5)
                .background(starColor.opacity(passed ? 0.12 : 0.24))
                .foregroundStyle(passed ? starColor.opacity(0.6) : starColor)
                .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)

            if let mult = event.volatilityMult {
                let multColor = RadarPalette.color(forMultiplier: mult.avg)
                Text(mult.avgBadgeText)
                    .font(.system(size: 8.5, weight: .heavy, design: .monospaced))
                    .padding(.horizontal, 4)
                    .padding(.vertical, 1.5)
                    .background(multColor.opacity(passed ? 0.10 : 0.20))
                    .foregroundStyle(passed ? multColor.opacity(0.55) : multColor)
                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
            }

            Text(event.titleZh)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(passed ? RadarPalette.mutedText : .white)
                .lineLimit(1)

            Spacer(minLength: 2)

            HStack(spacing: 3) {
                ForEach(event.instruments.prefix(3)) { tag in
                    Text(tag.rawValue)
                        .font(.system(size: 8, weight: .bold, design: .monospaced))
                        .foregroundStyle(RadarPalette.color(for: tag).opacity(passed ? 0.55 : 0.95))
                }
            }

            if let metric = compactMetricText {
                Text(metric)
                    .font(.system(size: 9, weight: .medium, design: .monospaced))
                    .foregroundStyle(event.actual != nil ? RadarPalette.warningAmber : RadarPalette.mutedText)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 4.5)
        .background(RadarPalette.cardSurface.opacity(passed ? 0.55 : 0.95))
        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
    }

    private var compactMetricText: String? {
        if let actual = event.actual, !actual.isEmpty {
            return "实\(actual)"
        }
        if let forecast = event.forecast, !forecast.isEmpty {
            return "预\(forecast)"
        }
        if let previous = event.previous, !previous.isEmpty {
            return "前\(previous)"
        }
        return nil
    }
}

#Preview(as: .systemMedium) {
    MacroRadarWidget()
} timeline: {
    MacroRadarEntry(date: .now, snapshot: .placeholder, minStars: 3, isPlaceholder: true)
}

#Preview(as: .systemLarge) {
    MacroRadarWidget()
} timeline: {
    MacroRadarEntry(date: .now, snapshot: .placeholder, minStars: 3, isPlaceholder: true)
}

#Preview(as: .accessoryRectangular) {
    MacroRadarWidget()
} timeline: {
    MacroRadarEntry(date: .now, snapshot: .placeholder, minStars: 3, isPlaceholder: true)
}

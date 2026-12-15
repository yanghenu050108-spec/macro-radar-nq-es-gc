import SwiftUI

struct ContentView: View {
    @ObservedObject var viewModel: MacroRadarViewModel

    var body: some View {
        TabView(selection: $viewModel.selectedTab) {
            TodayRadarTab(viewModel: viewModel)
                .tabItem {
                    Label("今日雷达", systemImage: "dot.radiowaves.left.and.right")
                }
                .tag(RadarTab.today)

            UpcomingAndHolidaysTab(viewModel: viewModel)
                .tabItem {
                    Label("未来与休市", systemImage: "calendar")
                }
                .tag(RadarTab.upcoming)

            SettingsTab(viewModel: viewModel)
                .tabItem {
                    Label("设置", systemImage: "gearshape.fill")
                }
                .tag(RadarTab.settings)
        }
        .background(RadarPalette.background)
    }
}

// MARK: - Tab 1: 今日雷达

private struct TodayRadarTab: View {
    @ObservedObject var viewModel: MacroRadarViewModel

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                let now = context.date
                let snapshot = viewModel.snapshot
                let briefing = snapshot.activeBriefing(at: now)
                let nextCluster = snapshot.nextUpcomingCluster(after: now, minStars: viewModel.minStars)
                    ?? snapshot.nextUpcomingCluster(after: now, minStars: 1)

                ScrollView {
                    LazyVStack(spacing: 14) {
                        if viewModel.isShowingDemoData {
                            DemoDataBanner {
                                viewModel.selectedTab = .settings
                            }
                        }

                        if let error = viewModel.errorMessage, !viewModel.isShowingDemoData {
                            ErrorBanner(message: error)
                        }

                        if let briefing {
                            SessionHeaderCard(
                                briefing: briefing,
                                focusInstruments: snapshot.focusInstruments,
                                isTodayExact: briefing.dateBjt == MacroCalendar.bjtDateString(from: now)
                            )

                            ForEach(briefing.notices) { notice in
                                SessionNoticeAlertCard(notice: notice)
                            }
                        }

                        if let volatility = snapshot.marketVolatility, volatility.hasAnyReading {
                            MarketVolatilityCard(volatility: volatility)
                        }

                        if let nextCluster {
                            NextEventCountdownPill(
                                cluster: nextCluster,
                                now: now
                            )
                        }

                        if let briefing {
                            TodayEventsSection(
                                briefing: briefing,
                                minStars: viewModel.minStars,
                                now: now,
                                onSelectMinStars: { viewModel.updateMinStars($0) }
                            )
                        } else {
                            EmptyRadarCard(
                                title: "暂无交易日快照",
                                subtitle: "请在「设置」中填入 snapshot.json 地址并点击立即同步。"
                            )
                        }

                        SyncFooterView(
                            snapshot: snapshot,
                            lastSyncDate: viewModel.lastSyncDate,
                            isDemo: viewModel.isShowingDemoData
                        )
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .padding(.bottom, 24)
                }
                .background(RadarPalette.background.ignoresSafeArea())
                .refreshable {
                    await viewModel.refresh(showStatusFeedback: false)
                }
            }
            .navigationTitle("今日雷达")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await viewModel.refresh(showStatusFeedback: false) }
                    } label: {
                        if viewModel.isRefreshing {
                            ProgressView()
                                .controlSize(.small)
                        } else {
                            Image(systemName: "arrow.clockwise")
                                .font(.body.weight(.semibold))
                        }
                    }
                    .disabled(viewModel.isRefreshing)
                    .accessibilityLabel("刷新宏观数据")
                }
            }
        }
    }
}

private struct SessionHeaderCard: View {
    let briefing: DayBriefing
    let focusInstruments: [InstrumentTag]
    let isTodayExact: Bool

    private var accentColor: Color {
        RadarPalette.color(for: briefing.riskLevel)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(briefing.dateBjt)
                            .font(.system(.headline, design: .monospaced).weight(.bold))
                            .foregroundStyle(.white)
                        Text(briefing.weekdayZh)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(RadarPalette.secondaryText)
                        if !isTodayExact {
                            Text("最近交易日")
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(RadarPalette.elevatedSurface)
                                .foregroundStyle(RadarPalette.mutedText)
                                .clipShape(Capsule())
                        }
                    }
                    Text("北京时间 · Asia/Shanghai")
                        .font(.caption2)
                        .foregroundStyle(RadarPalette.mutedText)
                }

                Spacer()

                RiskBadgePill(text: briefing.riskBadgeZh, color: accentColor)
            }

            Divider()
                .overlay(RadarPalette.hairline)

            HStack(alignment: .top, spacing: 10) {
                Circle()
                    .fill(accentColor)
                    .frame(width: 8, height: 8)
                    .padding(.top, 5)

                VStack(alignment: .leading, spacing: 6) {
                    Text(briefing.sessionStatusZh)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.white)
                        .fixedSize(horizontal: false, vertical: true)

                    HStack(spacing: 6) {
                        ForEach(focusInstruments.isEmpty ? InstrumentTag.allCases : focusInstruments) { tag in
                            InstrumentPill(tag: tag)
                        }
                        Spacer()
                        if briefing.maxStars > 0 {
                            Text("最高 \(StarFormatter.filledAndEmpty(briefing.maxStars))")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(RadarPalette.color(forStars: briefing.maxStars))
                        }
                    }
                }
            }
        }
        .padding(16)
        .background(RadarPalette.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(accentColor.opacity(0.35), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

private struct SessionNoticeAlertCard: View {
    let notice: SessionNotice

    private var accentColor: Color {
        RadarPalette.color(for: notice.kind)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: notice.kind.sfSymbol)
                    .font(.headline)
                    .foregroundStyle(accentColor)

                Text(notice.shortBadgeZh)
                    .font(.caption.weight(.bold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(accentColor.opacity(0.22))
                    .foregroundStyle(accentColor)
                    .clipShape(Capsule())

                Text(notice.titleZh)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                    .lineLimit(2)

                Spacer(minLength: 0)
            }

            VStack(alignment: .leading, spacing: 6) {
                ScheduleLine(label: "NQ / ES", detail: notice.nqEsScheduleZh, tagColor: RadarPalette.color(for: .nq))
                ScheduleLine(label: "GC 黄金", detail: notice.gcScheduleZh, tagColor: RadarPalette.color(for: .gc))
            }
            .padding(10)
            .background(Color.black.opacity(0.28))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

            if !notice.liquidityNoteZh.isEmpty {
                Text(notice.liquidityNoteZh)
                    .font(.caption)
                    .foregroundStyle(RadarPalette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(14)
        .background(accentColor.opacity(0.12))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(accentColor.opacity(0.55), lineWidth: 1.2)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

private struct ScheduleLine: View {
    let label: String
    let detail: String
    let tagColor: Color

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label)
                .font(.system(.caption2, design: .monospaced).weight(.bold))
                .foregroundStyle(tagColor)
                .frame(width: 54, alignment: .leading)
            Text(detail)
                .font(.caption.weight(.medium))
                .foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
    }
}

private struct MarketVolatilityCard: View {
    let volatility: MarketVolatilitySnapshot

    private var borderColor: Color {
        volatility.isTermStructureInverted
            ? RadarPalette.dangerRed.opacity(0.60)
            : RadarPalette.hairline
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 6) {
                Image(systemName: "thermometer.medium")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(
                        volatility.isTermStructureInverted
                            ? RadarPalette.dangerRed
                            : RadarPalette.warningAmber
                    )

                Text("CBOE 波动率温度计")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                    .lineLimit(1)

                Spacer(minLength: 4)

                if volatility.isTermStructureInverted {
                    HStack(spacing: 4) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.system(size: 9, weight: .bold))
                        Text("短期倒挂 VIX9D > VIX")
                            .font(.system(size: 10, weight: .heavy))
                            .lineLimit(1)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(RadarPalette.dangerRed)
                    .foregroundStyle(.white)
                    .clipShape(Capsule())
                    .fixedSize(horizontal: true, vertical: false)
                } else if !volatility.asOfDate.isEmpty {
                    Text(MacroCalendar.shortDateLabel(volatility.asOfDate))
                        .font(.system(.caption2, design: .monospaced).weight(.semibold))
                        .foregroundStyle(RadarPalette.mutedText)
                }
            }

            if !volatility.primaryReadings.isEmpty {
                HStack(spacing: 8) {
                    ForEach(volatility.primaryReadings) { reading in
                        CboeMetricChip(reading: reading)
                    }
                }
            }

            if !volatility.summaryZh.isEmpty || (volatility.isTermStructureInverted && volatility.vix9d != nil) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    if volatility.isTermStructureInverted, let vix9d = volatility.vix9d {
                        let spreadText = volatility.inversionSpreadFormatted.map { " (\($0))" } ?? ""
                        Text("VIX9D \(vix9d.closeFormatted)\(spreadText)")
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(RadarPalette.dangerRed.opacity(0.18))
                            .foregroundStyle(RadarPalette.dangerRed)
                            .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                            .fixedSize(horizontal: true, vertical: false)
                    }

                    if !volatility.summaryZh.isEmpty {
                        Text(volatility.summaryZh)
                            .font(.caption2)
                            .foregroundStyle(RadarPalette.secondaryText)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    Spacer(minLength: 0)
                }
            }
        }
        .padding(14)
        .background(RadarPalette.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(borderColor, lineWidth: volatility.isTermStructureInverted ? 1.2 : 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

private struct CboeMetricChip: View {
    let reading: CboeIndexReading

    private var symbolColor: Color {
        RadarPalette.color(for: reading.symbol)
    }

    private var heatColor: Color {
        RadarPalette.color(forCboeReading: reading)
    }

    private var changeColor: Color {
        guard let pct = reading.changePct else { return RadarPalette.mutedText }
        return pct >= 0 ? RadarPalette.dangerRed : RadarPalette.calmGreen
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(reading.symbol.shortLabelZh)
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(symbolColor)
                .lineLimit(1)

            Text(reading.closeFormatted)
                .font(.system(.title3, design: .monospaced).weight(.heavy))
                .foregroundStyle(.white)
                .lineLimit(1)
                .minimumScaleFactor(0.82)

            HStack(spacing: 4) {
                if let changeText = reading.changePctFormatted {
                    Text(changeText)
                        .font(.system(size: 10, weight: .bold, design: .monospaced))
                        .foregroundStyle(changeColor)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                if let pctText = reading.percentile1yFormatted {
                    Text(pctText)
                        .font(.system(size: 9, weight: .semibold, design: .monospaced))
                        .foregroundStyle(heatColor)
                        .lineLimit(1)
                }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RadarPalette.elevatedSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .stroke(heatColor.opacity(0.28), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
    }
}

private struct NextEventCountdownPill: View {
    let cluster: EventCluster
    let now: Date

    private var starColor: Color {
        RadarPalette.color(forStars: cluster.maxStars)
    }

    private var datePrefix: String {
        let today = MacroCalendar.bjtDateString(from: now)
        return cluster.dateBjt == today ? "" : "\(MacroCalendar.shortDateLabel(cluster.dateBjt)) "
    }

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "timer")
                .font(.subheadline.weight(.bold))
                .foregroundStyle(starColor)

            VStack(alignment: .leading, spacing: 3) {
                Text("距 \(datePrefix)\(cluster.timeBjt) \(cluster.compactTitleZh) 还有 \(MacroCalendar.countdownString(to: cluster.eventDate, from: now))")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white)
                    .lineLimit(2)

                HStack(spacing: 6) {
                    Text(StarFormatter.numericBadge(cluster.maxStars))
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(starColor)
                    if let mult = cluster.maxMultAvg, let multText = cluster.multiplierBadgeText {
                        let multColor = RadarPalette.color(forMultiplier: mult)
                        Text(multText)
                            .font(.system(size: 10, weight: .heavy, design: .monospaced))
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(multColor.opacity(0.20))
                            .foregroundStyle(multColor)
                            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                    }
                    ForEach(cluster.instruments) { tag in
                        InstrumentPill(tag: tag)
                    }
                }
            }

            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(
            LinearGradient(
                colors: [starColor.opacity(0.18), RadarPalette.cardSurface],
                startPoint: .leading,
                endPoint: .trailing
            )
        )
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(starColor.opacity(0.45), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

private struct TodayEventsSection: View {
    let briefing: DayBriefing
    let minStars: Int
    let now: Date
    let onSelectMinStars: (Int) -> Void

    private var displayedEvents: [MacroEvent] {
        briefing.filteredEvents(minStars: minStars)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("北京时间事件日程")
                    .font(.headline.weight(.bold))
                    .foregroundStyle(.white)

                Text("\(displayedEvents.count) 项")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(RadarPalette.mutedText)

                Spacer()

                HStack(spacing: 4) {
                    ForEach([3, 4, 5], id: \.self) { level in
                        Button {
                            onSelectMinStars(level)
                        } label: {
                            Text(level == 5 ? "5★" : "\(level)★+")
                                .font(.caption2.weight(.bold))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(minStars == level ? RadarPalette.color(forStars: level).opacity(0.26) : RadarPalette.elevatedSurface)
                                .foregroundStyle(minStars == level ? RadarPalette.color(forStars: level) : RadarPalette.mutedText)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if displayedEvents.isEmpty {
                EmptyRadarCard(
                    title: "今日无 ≥\(minStars)★ 宏观事件",
                    subtitle: briefing.events.isEmpty
                        ? "今日宏观日程清淡，专注价格行为与 CME 盘面结构。"
                        : "今日共有 \(briefing.events.count) 项更低星级事件，可调低星级过滤查看。"
                )
            } else {
                VStack(spacing: 8) {
                    ForEach(displayedEvents) { event in
                        MacroEventRow(event: event, isPassed: event.isPassed(at: now))
                    }
                }
            }
        }
    }
}

private struct MacroEventRow: View {
    let event: MacroEvent
    let isPassed: Bool
    @State private var showMultBreakdown: Bool = false

    private var starColor: Color {
        RadarPalette.color(forStars: event.stars)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(event.timeBjt)
                        .font(.system(.callout, design: .monospaced).weight(.bold))
                        .foregroundStyle(isPassed ? RadarPalette.mutedText : .white)

                    if isPassed {
                        Text("已公布")
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(RadarPalette.mutedText)
                    }
                }
                .frame(width: 50, alignment: .leading)

                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(event.titleZh)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(isPassed ? RadarPalette.secondaryText : .white)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 4)
                        Text(StarFormatter.filledAndEmpty(event.stars))
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(isPassed ? starColor.opacity(0.55) : starColor)
                    }

                    HStack(spacing: 6) {
                        Text(event.currency.rawValue)
                            .font(.system(.caption2, design: .monospaced).weight(.bold))
                            .padding(.horizontal, 5)
                            .padding(.vertical, 2)
                            .background(Color.white.opacity(0.08))
                            .foregroundStyle(RadarPalette.secondaryText)
                            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))

                        ForEach(event.instruments) { tag in
                            InstrumentPill(tag: tag)
                        }

                        if let mult = event.volatilityMult {
                            Button {
                                withAnimation(.easeInOut(duration: 0.18)) {
                                    showMultBreakdown.toggle()
                                }
                            } label: {
                                VolatilityMultiplierPill(
                                    multiplier: mult,
                                    isExpanded: showMultBreakdown,
                                    isPassed: isPassed
                                )
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("展开 NQ ES GC 波动倍率详情")
                        }

                        Spacer()

                        Text(StarFormatter.numericBadge(event.stars))
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(isPassed ? starColor.opacity(0.55) : starColor)
                    }

                    if showMultBreakdown, let mult = event.volatilityMult {
                        HStack(spacing: 10) {
                            Text("实证波幅")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(RadarPalette.mutedText)
                            MultiplierInstrumentValue(tag: .nq, value: mult.nq)
                            MultiplierInstrumentValue(tag: .es, value: mult.es)
                            MultiplierInstrumentValue(tag: .gc, value: mult.gc)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(RadarPalette.elevatedSurface)
                        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                    }

                    if event.hasMetrics {
                        HStack(spacing: 12) {
                            if let actual = event.actual, !actual.isEmpty {
                                MetricChip(label: "公布", value: actual, highlight: true)
                            }
                            if let forecast = event.forecast, !forecast.isEmpty {
                                MetricChip(label: "预期", value: forecast, highlight: false)
                            }
                            if let previous = event.previous, !previous.isEmpty {
                                MetricChip(label: "前值", value: previous, highlight: false)
                            }
                        }
                        .padding(.top, 2)
                    }

                    if let tip = event.traderTipZh, !tip.isEmpty {
                        HStack(alignment: .firstTextBaseline, spacing: 5) {
                            Image(systemName: "lightbulb.fill")
                                .font(.system(size: 9, weight: .semibold))
                                .foregroundStyle(RadarPalette.warningAmber.opacity(isPassed ? 0.55 : 0.90))
                            Text(tip)
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(RadarPalette.secondaryText)
                                .lineLimit(showMultBreakdown ? 3 : 1)
                        }
                        .padding(.top, 1)
                    }
                }
            }
        }
        .padding(12)
        .background(RadarPalette.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(isPassed ? RadarPalette.hairline : starColor.opacity(0.28), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .opacity(isPassed ? 0.65 : 1.0)
    }
}

private struct VolatilityMultiplierPill: View {
    let multiplier: VolatilityMultiplier
    let isExpanded: Bool
    let isPassed: Bool

    var body: some View {
        let color = RadarPalette.color(forMultiplier: multiplier.avg)
        HStack(spacing: 3) {
            Text(multiplier.avgBadgeText)
                .font(.system(size: 10, weight: .heavy, design: .monospaced))
            Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                .font(.system(size: 7.5, weight: .bold))
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(color.opacity(isPassed ? 0.12 : 0.22))
        .foregroundStyle(isPassed ? color.opacity(0.60) : color)
        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
    }
}

private struct MultiplierInstrumentValue: View {
    let tag: InstrumentTag
    let value: Double

    var body: some View {
        HStack(spacing: 3) {
            Text(tag.rawValue)
                .font(.system(size: 10, weight: .bold, design: .monospaced))
                .foregroundStyle(RadarPalette.color(for: tag))
            Text(VolatilityMultiplier.format(value))
                .font(.system(size: 10, weight: .bold, design: .monospaced))
                .foregroundStyle(.white)
        }
    }
}

private struct MetricChip: View {
    let label: String
    let value: String
    let highlight: Bool

    var body: some View {
        HStack(spacing: 3) {
            Text(label)
                .font(.caption2)
                .foregroundStyle(RadarPalette.mutedText)
            Text(value)
                .font(.system(.caption, design: .monospaced).weight(highlight ? .bold : .semibold))
                .foregroundStyle(highlight ? RadarPalette.warningAmber : .white)
        }
    }
}

// MARK: - Tab 2: 未来与休市

private struct UpcomingAndHolidaysTab: View {
    @ObservedObject var viewModel: MacroRadarViewModel

    var body: some View {
        NavigationStack {
            let now = Date()
            let notices = viewModel.snapshot.upcomingSessionNotices(from: now)
            let upcomingDays = viewModel.snapshot.upcomingDays(from: now, limit: 14)

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundStyle(RadarPalette.warningAmber)
                            Text("未来30天停盘 / 休市 / 流动性 / 四巫日")
                                .font(.headline.weight(.bold))
                                .foregroundStyle(.white)
                        }

                        if notices.isEmpty {
                            EmptyRadarCard(
                                title: "未来 30 天无特殊停盘或提前休市安排",
                                subtitle: "CME NQ / ES / GC 预计按常规时段连续交易。"
                            )
                        } else {
                            ForEach(notices) { notice in
                                UpcomingNoticeRowCard(notice: notice)
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Text("未来 7–14 天宏观日程（北京时间）")
                                .font(.headline.weight(.bold))
                                .foregroundStyle(.white)
                            Spacer()
                            Text("过滤 ≥\(viewModel.minStars)★")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(RadarPalette.mutedText)
                        }

                        if upcomingDays.isEmpty {
                            EmptyRadarCard(
                                title: "暂无未来日程数据",
                                subtitle: "下拉刷新或检查快照 URL 是否正常运行。"
                            )
                        } else {
                            ForEach(upcomingDays) { day in
                                UpcomingDayGroupCard(day: day, minStars: viewModel.minStars)
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 24)
            }
            .background(RadarPalette.background.ignoresSafeArea())
            .refreshable {
                await viewModel.refresh(showStatusFeedback: false)
            }
            .navigationTitle("未来与休市")
            .navigationBarTitleDisplayMode(.large)
        }
    }
}

private struct UpcomingNoticeRowCard: View {
    let notice: SessionNotice

    private var accentColor: Color {
        RadarPalette.color(for: notice.kind)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(notice.dateBjt)
                    .font(.system(.caption, design: .monospaced).weight(.bold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(RadarPalette.elevatedSurface)
                    .clipShape(Capsule())

                Text(notice.shortBadgeZh)
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(accentColor.opacity(0.22))
                    .foregroundStyle(accentColor)
                    .clipShape(Capsule())

                Spacer()

                HStack(spacing: 4) {
                    ForEach(notice.affectedInstruments) { tag in
                        InstrumentPill(tag: tag)
                    }
                }
            }

            Text(notice.titleZh)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(.white)

            VStack(alignment: .leading, spacing: 4) {
                ScheduleLine(label: "NQ / ES", detail: notice.nqEsScheduleZh, tagColor: RadarPalette.color(for: .nq))
                ScheduleLine(label: "GC 黄金", detail: notice.gcScheduleZh, tagColor: RadarPalette.color(for: .gc))
            }

            if !notice.liquidityNoteZh.isEmpty {
                Text(notice.liquidityNoteZh)
                    .font(.caption)
                    .foregroundStyle(RadarPalette.mutedText)
            }
        }
        .padding(14)
        .background(RadarPalette.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(accentColor.opacity(0.45), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

private struct UpcomingDayGroupCard: View {
    let day: DayBriefing
    let minStars: Int

    private var events: [MacroEvent] {
        day.filteredEvents(minStars: minStars)
    }

    private var accentColor: Color {
        RadarPalette.color(for: day.riskLevel)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text(day.dateBjt)
                    .font(.system(.subheadline, design: .monospaced).weight(.bold))
                    .foregroundStyle(.white)
                Text(day.weekdayZh)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(RadarPalette.secondaryText)

                Spacer()

                RiskBadgePill(text: day.riskBadgeZh, color: accentColor)
            }

            Text(day.sessionStatusZh)
                .font(.caption)
                .foregroundStyle(RadarPalette.secondaryText)

            if !day.notices.isEmpty {
                ForEach(day.notices) { notice in
                    HStack(spacing: 6) {
                        Image(systemName: notice.kind.sfSymbol)
                            .font(.caption2)
                            .foregroundStyle(RadarPalette.color(for: notice.kind))
                        Text("\(notice.shortBadgeZh)：\(notice.nqEsScheduleZh)")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(RadarPalette.color(for: notice.kind))
                            .lineLimit(2)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RadarPalette.color(for: notice.kind).opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
            }

            if events.isEmpty {
                Text(day.isWeekend ? "周末休市" : "无 ≥\(minStars)★ 宏观事件")
                    .font(.caption)
                    .foregroundStyle(RadarPalette.mutedText)
            } else {
                VStack(spacing: 6) {
                    ForEach(events) { event in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(event.timeBjt)
                                .font(.system(.caption, design: .monospaced).weight(.bold))
                                .foregroundStyle(.white)
                                .frame(width: 42, alignment: .leading)

                            Text(StarFormatter.numericBadge(event.stars))
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(RadarPalette.color(forStars: event.stars))
                                .frame(width: 24, alignment: .leading)

                            if let mult = event.volatilityMult {
                                let multColor = RadarPalette.color(forMultiplier: mult.avg)
                                Text(mult.avgBadgeText)
                                    .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                                    .padding(.horizontal, 4)
                                    .padding(.vertical, 1)
                                    .background(multColor.opacity(0.18))
                                    .foregroundStyle(multColor)
                                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                            }

                            Text(event.titleZh)
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.white)
                                .lineLimit(1)

                            Spacer(minLength: 4)

                            if let forecast = event.forecast, !forecast.isEmpty {
                                Text("预 \(forecast)")
                                    .font(.system(.caption2, design: .monospaced))
                                    .foregroundStyle(RadarPalette.mutedText)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
        }
        .padding(14)
        .background(RadarPalette.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(RadarPalette.hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

// MARK: - Tab 3: 设置

private struct SettingsTab: View {
    @ObservedObject var viewModel: MacroRadarViewModel

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    // 数据源 URL 配置
                    VStack(alignment: .leading, spacing: 12) {
                        SectionHeaderLabel(icon: "link", title: "快照数据源 (snapshot.json)")

                        Text("填入 GitHub Pages 或自有 HTTPS 托管的 snapshot.json 地址，App 与锁屏/主屏小组件通过 App Group 自动共享最新数据。")
                            .font(.caption)
                            .foregroundStyle(RadarPalette.mutedText)

                        TextField("https://<用户名>.github.io/<仓库名>/snapshot.json", text: $viewModel.configuredURL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                            .font(.system(.subheadline, design: .monospaced))
                            .padding(12)
                            .background(RadarPalette.elevatedSurface)
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .stroke(RadarPalette.hairline, lineWidth: 1)
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

                        Button {
                            Task { await viewModel.saveURLAndRefresh() }
                        } label: {
                            HStack(spacing: 8) {
                                if viewModel.isRefreshing {
                                    ProgressView()
                                        .tint(.black)
                                } else {
                                    Image(systemName: "arrow.clockwise")
                                        .font(.subheadline.weight(.bold))
                                }
                                Text(viewModel.isRefreshing ? "正在同步并刷新小组件..." : "立即同步并刷新小组件")
                                    .font(.subheadline.weight(.bold))
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .background(RadarPalette.warningAmber)
                            .foregroundStyle(.black)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                        .disabled(viewModel.isRefreshing)

                        if let status = viewModel.statusBannerMessage {
                            HStack(spacing: 6) {
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundStyle(RadarPalette.calmGreen)
                                Text(status)
                                    .font(.caption)
                                    .foregroundStyle(RadarPalette.calmGreen)
                            }
                        }

                        if let error = viewModel.errorMessage {
                            HStack(alignment: .top, spacing: 6) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .foregroundStyle(RadarPalette.dangerRed)
                                Text(error)
                                    .font(.caption)
                                    .foregroundStyle(RadarPalette.dangerRed)
                            }
                        }
                    }
                    .padding(16)
                    .background(RadarPalette.cardSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(RadarPalette.hairline, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))

                    // 星级过滤
                    VStack(alignment: .leading, spacing: 12) {
                        SectionHeaderLabel(icon: "slider.horizontal.3", title: "最低显示星级过滤")

                        Picker("最低星级", selection: Binding(
                            get: { viewModel.minStars },
                            set: { viewModel.updateMinStars($0) }
                        )) {
                            Text("3★ 及以上").tag(3)
                            Text("4★ 及以上").tag(4)
                            Text("仅 5★ 核弹").tag(5)
                        }
                        .pickerStyle(.segmented)

                        Text("同步生效于「今日雷达」、未来日程以及所有锁屏/主屏小组件。")
                            .font(.caption)
                            .foregroundStyle(RadarPalette.mutedText)
                    }
                    .padding(16)
                    .background(RadarPalette.cardSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(RadarPalette.hairline, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))

                    // 小组件添加指南
                    VStack(alignment: .leading, spacing: 12) {
                        SectionHeaderLabel(icon: "square.grid.2x2.fill", title: "锁屏与主屏小组件添加指南")

                        GuideStepRow(
                            number: "1",
                            title: "iPhone 锁屏小组件（推荐矩形 + 顶部单行）",
                            detail: "长按锁屏 → 点击「自定义」→ 选择「锁定屏幕」→ 在时间下方添加「宏观雷达」矩形/圆形小组件，或在时间上方添加单行倒计时。"
                        )

                        GuideStepRow(
                            number: "2",
                            title: "iPhone 主屏小组件（小 / 中 / 大尺寸）",
                            detail: "长按主屏幕空白处 → 左上角点击「+」→ 搜索「宏观雷达」→ 选择 2x2 / 4x2 / 4x4 暗黑交易面板。"
                        )

                        GuideStepRow(
                            number: "3",
                            title: "后台自动刷新与事件过期变暗",
                            detail: "小组件每 30 分钟自动拉取一次快照，并在每个数据公布后 1 分钟自动刷新时间线，让已公布事件自动变暗、下个催化置顶。"
                        )
                    }
                    .padding(16)
                    .background(RadarPalette.cardSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(RadarPalette.hairline, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))

                    // 当前快照诊断信息
                    VStack(alignment: .leading, spacing: 8) {
                        SectionHeaderLabel(icon: "antenna.radiowaves.left.and.right", title: "同步状态")

                        DiagnosticRow(label: "数据模式", value: viewModel.isShowingDemoData ? "内置示例数据" : "实时快照")
                        DiagnosticRow(label: "主数据源", value: viewModel.snapshot.sources.primary.displayName)
                        if let secondary = viewModel.snapshot.sources.secondary {
                            DiagnosticRow(label: "备用源", value: secondary.displayName)
                        }
                        DiagnosticRow(label: "快照生成", value: viewModel.snapshot.generatedAtBjt)
                        if let lastSync = viewModel.lastSyncDate {
                            DiagnosticRow(label: "本机同步", value: "\(MacroCalendar.bjtShortTimestamp(from: lastSync)) BJT")
                        }
                        DiagnosticRow(label: "App Group", value: SnapshotStore.isUsingAppGroup ? "已连接共享容器" : "预览/本地降级")

                        if !viewModel.snapshot.sources.warnings.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("数据源告警")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(RadarPalette.warningAmber)
                                ForEach(viewModel.snapshot.sources.warnings, id: \.self) { warning in
                                    Text("• \(warning)")
                                        .font(.caption2)
                                        .foregroundStyle(RadarPalette.mutedText)
                                }
                            }
                            .padding(.top, 4)
                        }
                    }
                    .padding(16)
                    .background(RadarPalette.cardSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(RadarPalette.hairline, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 28)
            }
            .background(RadarPalette.background.ignoresSafeArea())
            .navigationTitle("设置")
            .navigationBarTitleDisplayMode(.large)
        }
    }
}

// MARK: - Shared Subviews

private struct RiskBadgePill: View {
    let text: String
    let color: Color

    var body: some View {
        Text(text)
            .font(.caption.weight(.bold))
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(color.opacity(0.20))
            .foregroundStyle(color)
            .overlay(
                Capsule()
                    .stroke(color.opacity(0.55), lineWidth: 1)
            )
            .clipShape(Capsule())
    }
}

private struct InstrumentPill: View {
    let tag: InstrumentTag

    var body: some View {
        let color = RadarPalette.color(for: tag)
        Text(tag.rawValue)
            .font(.system(size: 10, weight: .bold, design: .monospaced))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(color.opacity(0.18))
            .foregroundStyle(color)
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
    }
}

private struct DemoDataBanner: View {
    let onTapConfigure: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "info.circle")
                .foregroundStyle(RadarPalette.infoBlue)
            VStack(alignment: .leading, spacing: 2) {
                Text("当前展示内置示例数据")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(.white)
                Text("配置你的 snapshot.json 地址后即可实时同步 NQ/ES/GC 日程")
                    .font(.caption2)
                    .foregroundStyle(RadarPalette.mutedText)
            }
            Spacer()
            Button("去配置", action: onTapConfigure)
                .font(.caption.weight(.bold))
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(RadarPalette.infoBlue.opacity(0.22))
                .foregroundStyle(RadarPalette.infoBlue)
                .clipShape(Capsule())
        }
        .padding(12)
        .background(RadarPalette.infoBlue.opacity(0.10))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(RadarPalette.infoBlue.opacity(0.35), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

private struct ErrorBanner: View {
    let message: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(RadarPalette.dangerRed)
            Text(message)
                .font(.caption)
                .foregroundStyle(RadarPalette.dangerRed)
            Spacer(minLength: 0)
        }
        .padding(12)
        .background(RadarPalette.dangerRed.opacity(0.12))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(RadarPalette.dangerRed.opacity(0.40), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

private struct EmptyRadarCard: View {
    let title: String
    let subtitle: String

    var body: some View {
        VStack(spacing: 6) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.white)
            Text(subtitle)
                .font(.caption)
                .foregroundStyle(RadarPalette.mutedText)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 22)
        .padding(.horizontal, 16)
        .background(RadarPalette.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(RadarPalette.hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

private struct SyncFooterView: View {
    let snapshot: FeedSnapshot
    let lastSyncDate: Date?
    let isDemo: Bool

    var body: some View {
        VStack(spacing: 4) {
            Text("快照更新：\(snapshot.generatedAtBjt)")
            if let lastSyncDate, !isDemo {
                Text("本机同步：\(MacroCalendar.bjtShortTimestamp(from: lastSyncDate)) BJT · 下拉刷新")
            } else {
                Text("下拉刷新最新宏观数据")
            }
        }
        .font(.caption2)
        .foregroundStyle(RadarPalette.mutedText)
        .frame(maxWidth: .infinity)
        .padding(.top, 6)
    }
}

private struct SectionHeaderLabel: View {
    let icon: String
    let title: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: icon)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(RadarPalette.warningAmber)
            Text(title)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(.white)
        }
    }
}

private struct GuideStepRow: View {
    let number: String
    let title: String
    let detail: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Text(number)
                .font(.system(.caption, design: .monospaced).weight(.bold))
                .frame(width: 22, height: 22)
                .background(RadarPalette.warningAmber.opacity(0.22))
                .foregroundStyle(RadarPalette.warningAmber)
                .clipShape(Circle())

            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.caption.weight(.bold))
                    .foregroundStyle(.white)
                Text(detail)
                    .font(.caption2)
                    .foregroundStyle(RadarPalette.mutedText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

private struct DiagnosticRow: View {
    let label: String
    let value: String

    var body: some View {
        HStack {
            Text(label)
                .font(.caption)
                .foregroundStyle(RadarPalette.mutedText)
            Spacer()
            Text(value)
                .font(.system(.caption, design: .monospaced))
                .foregroundStyle(.white)
                .lineLimit(1)
        }
    }
}

#Preview {
    ContentView(viewModel: MacroRadarViewModel())
        .preferredColorScheme(.dark)
}

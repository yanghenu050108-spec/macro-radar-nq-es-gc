import Foundation
import SwiftUI

// MARK: - Domain Enums (1:1 mirror of src/domain/types.ts)

public enum InstrumentTag: String, Codable, CaseIterable, Hashable, Sendable, Identifiable {
    case nq = "NQ"
    case es = "ES"
    case gc = "GC"

    public var id: String { rawValue }
}

public enum CurrencyCode: String, Codable, CaseIterable, Hashable, Sendable {
    case usd = "USD"
    case eur = "EUR"
    case gbp = "GBP"
    case jpy = "JPY"
    case cny = "CNY"
    case cad = "CAD"
    case aud = "AUD"
    case nzd = "NZD"
    case chf = "CHF"
}

public enum FeedSourceName: String, Codable, Hashable, Sendable {
    case forexfactory
    case tradingview

    public var displayName: String {
        switch self {
        case .forexfactory: return "ForexFactory"
        case .tradingview: return "TradingView"
        }
    }
}

public enum CboeSymbol: String, Codable, CaseIterable, Hashable, Sendable, Identifiable {
    case vix = "VIX"
    case vix9d = "VIX9D"
    case vxn = "VXN"
    case gvz = "GVZ"

    public var id: String { rawValue }

    public var shortLabelZh: String {
        switch self {
        case .vxn: return "纳指 VXN"
        case .vix: return "标普 VIX"
        case .gvz: return "黄金 GVZ"
        case .vix9d: return "9日 VIX9D"
        }
    }
}

public enum DayRiskLevel: String, Codable, Hashable, Sendable {
    case calm
    case elevated
    case high
    case extreme
    case holidayThin = "holiday_thin"
    case holidayClosed = "holiday_closed"

    public var severityRank: Int {
        switch self {
        case .holidayClosed: return 5
        case .extreme: return 4
        case .high: return 3
        case .holidayThin: return 2
        case .elevated: return 1
        case .calm: return 0
        }
    }
}

public enum SessionNoticeKind: String, Codable, Hashable, Sendable {
    case fullClose = "full_close"
    case earlyClose = "early_close"
    case bondCloseThin = "bond_close_thin"
    case euHolidayThin = "eu_holiday_thin"
    case xmasNewyearThin = "xmas_newyear_thin"
    case preHolidayThin = "pre_holiday_thin"
    case monthEndRebalance = "month_end_rebalance"
    case chinaHolidayGcThin = "china_holiday_gc_thin"
    case quadrupleWitching = "quadruple_witching"
    case dstShift = "dst_shift"

    public var severityRank: Int {
        switch self {
        case .fullClose: return 10
        case .earlyClose: return 9
        case .quadrupleWitching: return 8
        case .dstShift: return 7
        case .monthEndRebalance: return 6
        case .xmasNewyearThin: return 5
        case .bondCloseThin: return 4
        case .preHolidayThin: return 3
        case .euHolidayThin: return 2
        case .chinaHolidayGcThin: return 1
        }
    }

    public var isMarketHoursDisruption: Bool {
        self == .fullClose || self == .earlyClose
    }

    public var labelZh: String {
        switch self {
        case .fullClose: return "全天停盘"
        case .earlyClose: return "提前休市"
        case .bondCloseThin: return "美债休市/流动性偏薄"
        case .euHolidayThin: return "欧洲休市/盘面偏清淡"
        case .xmasNewyearThin: return "圣诞新年周/流动性极薄"
        case .preHolidayThin: return "节前清淡/午后缩量"
        case .monthEndRebalance: return "月末调仓/尾盘异动"
        case .chinaHolidayGcThin: return "国内长假/亚盘黄金清淡"
        case .quadrupleWitching: return "四巫日"
        case .dstShift: return "夏/冬令时切换"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .fullClose: return "xmark.octagon.fill"
        case .earlyClose: return "clock.badge.exclamationmark"
        case .quadrupleWitching: return "bolt.fill"
        case .dstShift: return "clock.arrow.2.circlepath"
        case .monthEndRebalance: return "arrow.left.arrow.right.circle.fill"
        case .xmasNewyearThin: return "snowflake"
        case .preHolidayThin: return "hourglass"
        case .chinaHolidayGcThin: return "globe.asia.australia.fill"
        case .bondCloseThin, .euHolidayThin: return "waveform.path.ecg"
        }
    }
}

// MARK: - Domain Models (1:1 mirror of src/domain/types.ts)

public struct VolatilityMultiplier: Codable, Hashable, Sendable {
    public let avg: Double
    public let nq: Double
    public let es: Double
    public let gc: Double

    private enum CodingKeys: String, CodingKey {
        case avg
        case nq
        case es
        case gc
    }

    public init(avg: Double, nq: Double, es: Double, gc: Double) {
        self.avg = avg
        self.nq = nq
        self.es = es
        self.gc = gc
    }

    public static func format(_ value: Double) -> String {
        String(format: "%.1f×", value)
    }

    public var avgBadgeText: String {
        Self.format(avg)
    }

    public var breakdownText: String {
        String(format: "NQ %.1f× · ES %.1f× · GC %.1f×", nq, es, gc)
    }
}

public struct CboeIndexReading: Codable, Hashable, Sendable, Identifiable {
    public let symbol: CboeSymbol
    public let close: Double
    public let changePct: Double?
    public let percentile1y: Double?
    public let tradeDate: String

    public var id: String { symbol.rawValue }

    private enum CodingKeys: String, CodingKey {
        case symbol
        case close
        case changePct
        case percentile1y
        case tradeDate
    }

    public init(
        symbol: CboeSymbol,
        close: Double,
        changePct: Double?,
        percentile1y: Double?,
        tradeDate: String
    ) {
        self.symbol = symbol
        self.close = close
        self.changePct = changePct
        self.percentile1y = percentile1y
        self.tradeDate = tradeDate
    }

    public var closeFormatted: String {
        String(format: "%.1f", close)
    }

    public var changePctFormatted: String? {
        guard let changePct else { return nil }
        return String(format: "%+.1f%%", changePct)
    }

    public var percentile1yFormatted: String? {
        guard let percentile1y else { return nil }
        let clamped = max(0, min(100, Int(percentile1y.rounded())))
        return "1Y \(clamped)%"
    }
}

public struct MarketVolatilitySnapshot: Codable, Hashable, Sendable {
    public let asOfDate: String
    public let vix: CboeIndexReading?
    public let vix9d: CboeIndexReading?
    public let vxn: CboeIndexReading?
    public let gvz: CboeIndexReading?
    public let isTermStructureInverted: Bool
    public let inversionSpread: Double?
    public let summaryZh: String

    private enum CodingKeys: String, CodingKey {
        case asOfDate
        case vix
        case vix9d
        case vxn
        case gvz
        case isTermStructureInverted
        case inversionSpread
        case summaryZh
    }

    public init(
        asOfDate: String,
        vix: CboeIndexReading?,
        vix9d: CboeIndexReading?,
        vxn: CboeIndexReading?,
        gvz: CboeIndexReading?,
        isTermStructureInverted: Bool,
        inversionSpread: Double?,
        summaryZh: String
    ) {
        self.asOfDate = asOfDate
        self.vix = vix
        self.vix9d = vix9d
        self.vxn = vxn
        self.gvz = gvz
        self.isTermStructureInverted = isTermStructureInverted
        self.inversionSpread = inversionSpread
        self.summaryZh = summaryZh
    }

    public var primaryReadings: [CboeIndexReading] {
        [vxn, vix, gvz].compactMap { $0 }
    }

    public var hasAnyReading: Bool {
        vxn != nil || vix != nil || gvz != nil || vix9d != nil
    }

    public var compactStripText: String? {
        let items = primaryReadings.map { "\($0.symbol.rawValue) \($0.closeFormatted)" }
        return items.isEmpty ? nil : items.joined(separator: " · ")
    }

    public var inversionSpreadFormatted: String? {
        guard let inversionSpread else { return nil }
        return String(format: "%+.1f", inversionSpread)
    }
}

public struct SessionNotice: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let kind: SessionNoticeKind
    public let dateBjt: String
    public let stars: Int
    public let titleZh: String
    public let shortBadgeZh: String
    public let nqEsScheduleZh: String
    public let gcScheduleZh: String
    public let liquidityNoteZh: String
    public let affectedInstruments: [InstrumentTag]

    private enum CodingKeys: String, CodingKey {
        case id
        case kind
        case dateBjt
        case stars
        case titleZh
        case shortBadgeZh
        case nqEsScheduleZh
        case gcScheduleZh
        case liquidityNoteZh
        case affectedInstruments
    }

    public init(
        id: String,
        kind: SessionNoticeKind,
        dateBjt: String,
        stars: Int,
        titleZh: String,
        shortBadgeZh: String,
        nqEsScheduleZh: String,
        gcScheduleZh: String,
        liquidityNoteZh: String,
        affectedInstruments: [InstrumentTag]
    ) {
        self.id = id
        self.kind = kind
        self.dateBjt = dateBjt
        self.stars = stars
        self.titleZh = titleZh
        self.shortBadgeZh = shortBadgeZh
        self.nqEsScheduleZh = nqEsScheduleZh
        self.gcScheduleZh = gcScheduleZh
        self.liquidityNoteZh = liquidityNoteZh
        self.affectedInstruments = affectedInstruments
    }
}

public struct MacroEvent: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let utcIso: String
    public let utcMs: Int64
    public let dateBjt: String
    public let timeBjt: String
    public let currency: CurrencyCode
    public let rawTitle: String
    public let titleZh: String
    public let stars: Int
    public let instruments: [InstrumentTag]
    public let volatilityMult: VolatilityMultiplier?
    public let traderTipZh: String?
    public let forecast: String?
    public let previous: String?
    public let actual: String?
    public let source: FeedSourceName

    private enum CodingKeys: String, CodingKey {
        case id
        case utcIso
        case utcMs
        case dateBjt
        case timeBjt
        case currency
        case rawTitle
        case titleZh
        case stars
        case instruments
        case volatilityMult
        case traderTipZh
        case forecast
        case previous
        case actual
        case source
    }

    public init(
        id: String,
        utcIso: String,
        utcMs: Int64,
        dateBjt: String,
        timeBjt: String,
        currency: CurrencyCode,
        rawTitle: String,
        titleZh: String,
        stars: Int,
        instruments: [InstrumentTag],
        volatilityMult: VolatilityMultiplier? = nil,
        traderTipZh: String? = nil,
        forecast: String?,
        previous: String?,
        actual: String?,
        source: FeedSourceName
    ) {
        self.id = id
        self.utcIso = utcIso
        self.utcMs = utcMs
        self.dateBjt = dateBjt
        self.timeBjt = timeBjt
        self.currency = currency
        self.rawTitle = rawTitle
        self.titleZh = titleZh
        self.stars = stars
        self.instruments = instruments
        self.volatilityMult = volatilityMult
        self.traderTipZh = traderTipZh
        self.forecast = forecast
        self.previous = previous
        self.actual = actual
        self.source = source
    }

    public var eventDate: Date {
        Date(timeIntervalSince1970: Double(utcMs) / 1000.0)
    }

    public func isPassed(at now: Date = Date()) -> Bool {
        eventDate <= now
    }

    public var hasMetrics: Bool {
        (actual != nil && !(actual?.isEmpty ?? true))
            || (forecast != nil && !(forecast?.isEmpty ?? true))
            || (previous != nil && !(previous?.isEmpty ?? true))
    }
}

public struct EventCluster: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let utcIso: String
    public let utcMs: Int64
    public let dateBjt: String
    public let timeBjt: String
    public let currency: CurrencyCode
    public let maxStars: Int
    public let maxMultAvg: Double?
    public let compactTitleZh: String
    public let instruments: [InstrumentTag]
    public let eventIds: [String]

    private enum CodingKeys: String, CodingKey {
        case id
        case utcIso
        case utcMs
        case dateBjt
        case timeBjt
        case currency
        case maxStars
        case maxMultAvg
        case compactTitleZh
        case instruments
        case eventIds
    }

    public init(
        id: String,
        utcIso: String,
        utcMs: Int64,
        dateBjt: String,
        timeBjt: String,
        currency: CurrencyCode,
        maxStars: Int,
        maxMultAvg: Double? = nil,
        compactTitleZh: String,
        instruments: [InstrumentTag],
        eventIds: [String]
    ) {
        self.id = id
        self.utcIso = utcIso
        self.utcMs = utcMs
        self.dateBjt = dateBjt
        self.timeBjt = timeBjt
        self.currency = currency
        self.maxStars = maxStars
        self.maxMultAvg = maxMultAvg
        self.compactTitleZh = compactTitleZh
        self.instruments = instruments
        self.eventIds = eventIds
    }

    public var multiplierBadgeText: String? {
        guard let maxMultAvg, maxMultAvg > 0 else { return nil }
        return VolatilityMultiplier.format(maxMultAvg)
    }

    public var eventDate: Date {
        Date(timeIntervalSince1970: Double(utcMs) / 1000.0)
    }

    public func isPassed(at now: Date = Date()) -> Bool {
        eventDate <= now
    }
}

public struct DayBriefing: Codable, Identifiable, Hashable, Sendable {
    public let dateBjt: String
    public let weekdayZh: String
    public let isWeekend: Bool
    public let riskLevel: DayRiskLevel
    public let riskBadgeZh: String
    public let maxStars: Int
    public let sessionStatusZh: String
    public let notices: [SessionNotice]
    public let clusters: [EventCluster]
    public let events: [MacroEvent]

    public var id: String { dateBjt }

    private enum CodingKeys: String, CodingKey {
        case dateBjt
        case weekdayZh
        case isWeekend
        case riskLevel
        case riskBadgeZh
        case maxStars
        case sessionStatusZh
        case notices
        case clusters
        case events
    }

    public init(
        dateBjt: String,
        weekdayZh: String,
        isWeekend: Bool,
        riskLevel: DayRiskLevel,
        riskBadgeZh: String,
        maxStars: Int,
        sessionStatusZh: String,
        notices: [SessionNotice],
        clusters: [EventCluster],
        events: [MacroEvent]
    ) {
        self.dateBjt = dateBjt
        self.weekdayZh = weekdayZh
        self.isWeekend = isWeekend
        self.riskLevel = riskLevel
        self.riskBadgeZh = riskBadgeZh
        self.maxStars = maxStars
        self.sessionStatusZh = sessionStatusZh
        self.notices = notices
        self.clusters = clusters
        self.events = events
    }

    public var primaryNotice: SessionNotice? {
        notices.max { lhs, rhs in
            if lhs.kind.severityRank != rhs.kind.severityRank {
                return lhs.kind.severityRank < rhs.kind.severityRank
            }
            return lhs.stars < rhs.stars
        }
    }

    public var circularBadgeText: String {
        if let notice = primaryNotice {
            switch notice.kind {
            case .fullClose: return "休市"
            case .earlyClose: return "早收"
            case .quadrupleWitching: return "四巫"
            case .dstShift: return "调时"
            case .monthEndRebalance:
                if maxStars >= 4 { return "\(maxStars)★" }
                return "调仓"
            case .xmasNewyearThin, .preHolidayThin, .bondCloseThin, .euHolidayThin, .chinaHolidayGcThin:
                if maxStars >= 3 { return "\(maxStars)★" }
                return "清淡"
            }
        }
        return maxStars > 0 ? "\(maxStars)★" : "平稳"
    }

    public var rectangularHeaderTag: String {
        if let notice = primaryNotice, notice.kind.isMarketHoursDisruption {
            return notice.kind == .fullClose ? "停盘" : "早收"
        }
        return maxStars > 0 ? "\(maxStars)★" : "平稳"
    }

    public func filteredClusters(minStars: Int) -> [EventCluster] {
        clusters
            .filter { $0.maxStars >= minStars }
            .sorted { $0.utcMs < $1.utcMs }
    }

    public func filteredEvents(minStars: Int) -> [MacroEvent] {
        events
            .filter { $0.stars >= minStars }
            .sorted {
                if $0.utcMs != $1.utcMs { return $0.utcMs < $1.utcMs }
                return $0.stars > $1.stars
            }
    }

    public func prioritizedClusters(at now: Date, minStars: Int, limit: Int) -> [EventCluster] {
        let matched = filteredClusters(minStars: minStars)
        let pool = matched.isEmpty ? clusters.sorted { $0.utcMs < $1.utcMs } : matched
        let upcoming = pool.filter { !$0.isPassed(at: now) }
        if !upcoming.isEmpty {
            return Array(upcoming.prefix(limit))
        }
        return Array(pool.suffix(limit))
    }

    public func prioritizedEvents(at now: Date, minStars: Int, limit: Int) -> [MacroEvent] {
        let matched = filteredEvents(minStars: minStars)
        let pool = matched.isEmpty ? events.sorted { $0.utcMs < $1.utcMs } : matched
        let upcoming = pool.filter { !$0.isPassed(at: now) }
        if upcoming.count >= limit {
            return Array(upcoming.prefix(limit))
        }
        if !upcoming.isEmpty {
            let passedTail = pool.filter { $0.isPassed(at: now) }.suffix(limit - upcoming.count)
            return Array(passedTail) + upcoming
        }
        return Array(pool.suffix(limit))
    }
}

public struct SnapshotSourceMeta: Codable, Hashable, Sendable {
    public let primary: FeedSourceName
    public let secondary: FeedSourceName?
    public let fetchedAtUtc: String
    public let warnings: [String]

    private enum CodingKeys: String, CodingKey {
        case primary
        case secondary
        case fetchedAtUtc
        case warnings
    }

    public init(
        primary: FeedSourceName,
        secondary: FeedSourceName?,
        fetchedAtUtc: String,
        warnings: [String]
    ) {
        self.primary = primary
        self.secondary = secondary
        self.fetchedAtUtc = fetchedAtUtc
        self.warnings = warnings
    }
}

public enum SnapshotDecodeError: LocalizedError, Sendable {
    case unsupportedSchemaVersion(Int)

    public var errorDescription: String? {
        switch self {
        case .unsupportedSchemaVersion(let version):
            return "不支持的快照 schemaVersion: \(version)（当前仅支持 v1）"
        }
    }
}

public struct FeedSnapshot: Codable, Hashable, Sendable {
    public let schemaVersion: Int
    public let generatedAtUtc: String
    public let generatedAtBjt: String
    public let timezone: String
    public let focusInstruments: [InstrumentTag]
    public let sources: SnapshotSourceMeta
    public let marketVolatility: MarketVolatilitySnapshot?
    public let days: [DayBriefing]
    public let upcomingNotices: [SessionNotice]

    private enum CodingKeys: String, CodingKey {
        case schemaVersion
        case generatedAtUtc
        case generatedAtBjt
        case timezone
        case focusInstruments
        case sources
        case marketVolatility
        case days
        case upcomingNotices
    }

    public init(
        schemaVersion: Int,
        generatedAtUtc: String,
        generatedAtBjt: String,
        timezone: String,
        focusInstruments: [InstrumentTag],
        sources: SnapshotSourceMeta,
        marketVolatility: MarketVolatilitySnapshot? = nil,
        days: [DayBriefing],
        upcomingNotices: [SessionNotice]
    ) {
        self.schemaVersion = schemaVersion
        self.generatedAtUtc = generatedAtUtc
        self.generatedAtBjt = generatedAtBjt
        self.timezone = timezone
        self.focusInstruments = focusInstruments
        self.sources = sources
        self.marketVolatility = marketVolatility
        self.days = days
        self.upcomingNotices = upcomingNotices
    }

    public static func decode(from data: Data) throws -> FeedSnapshot {
        let decoder = JSONDecoder()
        let snapshot = try decoder.decode(FeedSnapshot.self, from: data)
        guard snapshot.schemaVersion == 1 else {
            throw SnapshotDecodeError.unsupportedSchemaVersion(snapshot.schemaVersion)
        }
        return snapshot
    }

    public func encodeToData() throws -> Data {
        let encoder = JSONEncoder()
        return try encoder.encode(self)
    }

    public func todayBriefing(at now: Date = Date()) -> DayBriefing? {
        let todayKey = MacroCalendar.bjtDateString(from: now)
        return days.first { $0.dateBjt == todayKey }
    }

    public func activeBriefing(at now: Date = Date()) -> DayBriefing? {
        if let today = todayBriefing(at: now) {
            return today
        }
        let todayKey = MacroCalendar.bjtDateString(from: now)
        if let next = days.sorted(by: { $0.dateBjt < $1.dateBjt }).first(where: { $0.dateBjt >= todayKey }) {
            return next
        }
        return days.sorted(by: { $0.dateBjt < $1.dateBjt }).last
    }

    public func upcomingDays(from now: Date = Date(), limit: Int = 14) -> [DayBriefing] {
        let todayKey = MacroCalendar.bjtDateString(from: now)
        return Array(
            days
                .filter { $0.dateBjt >= todayKey }
                .sorted { $0.dateBjt < $1.dateBjt }
                .prefix(limit)
        )
    }

    public func upcomingSessionNotices(from now: Date = Date()) -> [SessionNotice] {
        let todayKey = MacroCalendar.bjtDateString(from: now)
        var seen = Set<String>()
        let merged = upcomingNotices + days.flatMap(\.notices)
        return merged
            .filter { $0.dateBjt >= todayKey }
            .filter { seen.insert($0.id).inserted }
            .sorted {
                if $0.dateBjt != $1.dateBjt { return $0.dateBjt < $1.dateBjt }
                return $0.kind.severityRank > $1.kind.severityRank
            }
    }

    public func nextUpcomingCluster(after now: Date = Date(), minStars: Int = 1) -> EventCluster? {
        let allClusters = days
            .flatMap(\.clusters)
            .filter { $0.eventDate > now && $0.maxStars >= minStars }
            .sorted { $0.utcMs < $1.utcMs }
        return allClusters.first
    }

    public func nextUpcomingEvent(after now: Date = Date(), minStars: Int = 1) -> MacroEvent? {
        let allEvents = days
            .flatMap(\.events)
            .filter { $0.eventDate > now && $0.stars >= minStars }
            .sorted {
                if $0.utcMs != $1.utcMs { return $0.utcMs < $1.utcMs }
                return $0.stars > $1.stars
            }
        return allEvents.first
    }

    public var generatedDate: Date? {
        MacroCalendar.parseIsoDate(generatedAtUtc)
    }
}

// MARK: - Beijing Time Calendar & Formatting Helpers

public enum MacroCalendar {
    public static let beijingTimeZone: TimeZone =
        TimeZone(identifier: "Asia/Shanghai") ?? TimeZone(secondsFromGMT: 8 * 3600)!

    private static var beijingCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = beijingTimeZone
        calendar.locale = Locale(identifier: "en_US_POSIX")
        return calendar
    }

    public static func bjtDateString(from date: Date = Date()) -> String {
        let comps = beijingCalendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", comps.year ?? 1970, comps.month ?? 1, comps.day ?? 1)
    }

    public static func bjtTimeString(from date: Date = Date()) -> String {
        let comps = beijingCalendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", comps.hour ?? 0, comps.minute ?? 0)
    }

    public static func bjtShortTimestamp(from date: Date = Date()) -> String {
        let comps = beijingCalendar.dateComponents([.month, .day, .hour, .minute], from: date)
        return String(
            format: "%02d-%02d %02d:%02d",
            comps.month ?? 1,
            comps.day ?? 1,
            comps.hour ?? 0,
            comps.minute ?? 0
        )
    }

    public static func shortDateLabel(_ dateBjt: String) -> String {
        let parts = dateBjt.split(separator: "-")
        guard parts.count == 3 else { return dateBjt }
        return "\(parts[1])/\(parts[2])"
    }

    public static func weekdayZh(for date: Date) -> String {
        let weekday = beijingCalendar.component(.weekday, from: date)
        switch weekday {
        case 1: return "周日"
        case 2: return "周一"
        case 3: return "周二"
        case 4: return "周三"
        case 5: return "周四"
        case 6: return "周五"
        case 7: return "周六"
        default: return ""
        }
    }

    public static func nextBjtMidnight(after date: Date = Date()) -> Date {
        let calendar = beijingCalendar
        let startOfToday = calendar.startOfDay(for: date)
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: startOfToday)
            ?? date.addingTimeInterval(24 * 3600)
        return tomorrow.addingTimeInterval(5)
    }

    public static func dateFromBjt(date: Date, dayOffset: Int, hour: Int, minute: Int) -> Date {
        let calendar = beijingCalendar
        let startOfDay = calendar.startOfDay(for: date)
        let targetDay = calendar.date(byAdding: .day, value: dayOffset, to: startOfDay) ?? startOfDay
        var comps = calendar.dateComponents([.year, .month, .day], from: targetDay)
        comps.hour = hour
        comps.minute = minute
        comps.second = 0
        return calendar.date(from: comps) ?? targetDay
    }

    public static func parseIsoDate(_ iso: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let parsed = withFraction.date(from: iso) {
            return parsed
        }
        let standard = ISO8601DateFormatter()
        standard.formatOptions = [.withInternetDateTime]
        return standard.date(from: iso)
    }

    public static func utcIsoString(from date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        return formatter.string(from: date)
    }

    public static func countdownString(to target: Date, from now: Date = Date()) -> String {
        let delta = Int(target.timeIntervalSince(now))
        if delta <= 0 {
            return "已公布"
        }
        if delta < 60 {
            return "不足 1 分钟"
        }
        let totalMinutes = (delta + 30) / 60
        let days = totalMinutes / (24 * 60)
        let hours = (totalMinutes % (24 * 60)) / 60
        let minutes = totalMinutes % 60
        if days > 0 {
            return hours > 0 ? "\(days) 天 \(hours) 小时" : "\(days) 天"
        }
        if hours > 0 {
            return minutes > 0 ? "\(hours) 小时 \(minutes) 分钟" : "\(hours) 小时"
        }
        return "\(minutes) 分钟"
    }
}

// MARK: - Star Formatting & Risk Color Palette

public enum StarFormatter {
    public static func filledAndEmpty(_ stars: Int) -> String {
        let clamped = max(0, min(5, stars))
        return String(repeating: "★", count: clamped) + String(repeating: "☆", count: 5 - clamped)
    }

    public static func filledOnly(_ stars: Int) -> String {
        let clamped = max(0, min(5, stars))
        return clamped > 0 ? String(repeating: "★", count: clamped) : "—"
    }

    public static func numericBadge(_ stars: Int) -> String {
        let clamped = max(0, min(5, stars))
        return clamped > 0 ? "\(clamped)★" : "平静"
    }
}

public enum RadarPalette {
    public static let background = Color(red: 0.035, green: 0.043, blue: 0.063)
    public static let cardSurface = Color(red: 0.078, green: 0.094, blue: 0.133)
    public static let elevatedSurface = Color(red: 0.114, green: 0.137, blue: 0.192)
    public static let hairline = Color.white.opacity(0.09)
    public static let mutedText = Color.white.opacity(0.58)
    public static let secondaryText = Color.white.opacity(0.76)

    public static let dangerRed = Color(red: 0.96, green: 0.27, blue: 0.31)
    public static let warningAmber = Color(red: 0.98, green: 0.65, blue: 0.18)
    public static let infoBlue = Color(red: 0.27, green: 0.63, blue: 0.98)
    public static let calmGreen = Color(red: 0.20, green: 0.82, blue: 0.55)

    public static func color(forStars stars: Int) -> Color {
        switch stars {
        case 5...: return dangerRed
        case 4: return warningAmber
        case 3: return infoBlue
        default: return calmGreen
        }
    }

    public static func color(for riskLevel: DayRiskLevel) -> Color {
        switch riskLevel {
        case .extreme, .holidayClosed:
            return dangerRed
        case .high, .holidayThin:
            return warningAmber
        case .elevated:
            return infoBlue
        case .calm:
            return calmGreen
        }
    }

    public static func color(for kind: SessionNoticeKind) -> Color {
        switch kind {
        case .fullClose:
            return dangerRed
        case .earlyClose, .quadrupleWitching, .monthEndRebalance:
            return warningAmber
        case .chinaHolidayGcThin:
            return color(for: .gc)
        case .xmasNewyearThin, .preHolidayThin, .bondCloseThin, .euHolidayThin, .dstShift:
            return infoBlue
        }
    }

    public static func color(forMultiplier value: Double) -> Color {
        if value >= 2.5 {
            return dangerRed
        }
        if value >= 1.6 {
            return warningAmber
        }
        return infoBlue
    }

    public static func color(for symbol: CboeSymbol) -> Color {
        switch symbol {
        case .vxn: return color(for: .nq)
        case .vix, .vix9d: return color(for: .es)
        case .gvz: return color(for: .gc)
        }
    }

    public static func color(forCboeReading reading: CboeIndexReading) -> Color {
        if let pct = reading.percentile1y {
            if pct >= 80 { return dangerRed }
            if pct >= 55 { return warningAmber }
            if pct >= 30 { return infoBlue }
            return calmGreen
        }
        switch reading.symbol {
        case .vix, .vix9d:
            if reading.close >= 25 { return dangerRed }
            if reading.close >= 18 { return warningAmber }
            return calmGreen
        case .vxn, .gvz:
            if reading.close >= 30 { return dangerRed }
            if reading.close >= 22 { return warningAmber }
            return calmGreen
        }
    }

    public static func color(for instrument: InstrumentTag) -> Color {
        switch instrument {
        case .nq: return Color(red: 0.35, green: 0.72, blue: 1.00)
        case .es: return Color(red: 0.67, green: 0.55, blue: 0.98)
        case .gc: return Color(red: 0.98, green: 0.78, blue: 0.24)
        }
    }
}

// MARK: - Realistic Placeholder Snapshot (Previews & WidgetKit Gallery)

public extension FeedSnapshot {
    static var placeholder: FeedSnapshot {
        makePlaceholder(referenceDate: Date())
    }

    static func makePlaceholder(referenceDate now: Date) -> FeedSnapshot {
        let todayDate = MacroCalendar.bjtDateString(from: now)
        let todayWeekday = MacroCalendar.weekdayZh(for: now)

        let cpiDate = MacroCalendar.dateFromBjt(date: now, dayOffset: 0, hour: 20, minute: 30)
        let michiganDate = MacroCalendar.dateFromBjt(date: now, dayOffset: 0, hour: 22, minute: 0)
        let fomcDate = MacroCalendar.dateFromBjt(date: now, dayOffset: 1, hour: 2, minute: 0)

        let tomorrowRef = MacroCalendar.dateFromBjt(date: now, dayOffset: 1, hour: 12, minute: 0)
        let tomorrowDate = MacroCalendar.bjtDateString(from: tomorrowRef)
        let tomorrowWeekday = MacroCalendar.weekdayZh(for: tomorrowRef)

        let holidayRef = MacroCalendar.dateFromBjt(date: now, dayOffset: 5, hour: 12, minute: 0)
        let holidayDate = MacroCalendar.bjtDateString(from: holidayRef)
        let holidayWeekday = MacroCalendar.weekdayZh(for: holidayRef)

        let cpiMs = Int64(cpiDate.timeIntervalSince1970 * 1000)
        let michiganMs = Int64(michiganDate.timeIntervalSince1970 * 1000)
        let fomcMs = Int64(fomcDate.timeIntervalSince1970 * 1000)

        let cpiHeadline = MacroEvent(
            id: "placeholder-cpi-yoy",
            utcIso: MacroCalendar.utcIsoString(from: cpiDate),
            utcMs: cpiMs,
            dateBjt: todayDate,
            timeBjt: "20:30",
            currency: .usd,
            rawTitle: "CPI y/y",
            titleZh: "美国CPI年率",
            stars: 5,
            instruments: [.nq, .es, .gc],
            volatilityMult: VolatilityMultiplier(avg: 3.5, nq: 3.8, es: 3.6, gc: 3.1),
            traderTipZh: "公布首 1–3 分钟极易双边扫损，核心月率超预期 0.1% 即触发 NQ/GC 剧烈重定价。",
            forecast: "2.7%",
            previous: "2.8%",
            actual: nil,
            source: .forexfactory
        )

        let cpiCore = MacroEvent(
            id: "placeholder-core-cpi-mom",
            utcIso: MacroCalendar.utcIsoString(from: cpiDate),
            utcMs: cpiMs,
            dateBjt: todayDate,
            timeBjt: "20:30",
            currency: .usd,
            rawTitle: "Core CPI m/m",
            titleZh: "美国核心CPI月率",
            stars: 5,
            instruments: [.nq, .es, .gc],
            volatilityMult: VolatilityMultiplier(avg: 3.4, nq: 3.7, es: 3.5, gc: 3.0),
            traderTipZh: "市场优先定价核心环比，与整体读数同向偏离时往往走出单边趋势。",
            forecast: "0.3%",
            previous: "0.3%",
            actual: nil,
            source: .forexfactory
        )

        let michigan = MacroEvent(
            id: "placeholder-uom-sentiment",
            utcIso: MacroCalendar.utcIsoString(from: michiganDate),
            utcMs: michiganMs,
            dateBjt: todayDate,
            timeBjt: "22:00",
            currency: .usd,
            rawTitle: "Prelim UoM Consumer Sentiment",
            titleZh: "密歇根消费者信心初值",
            stars: 3,
            instruments: [.nq, .es],
            volatilityMult: VolatilityMultiplier(avg: 1.3, nq: 1.4, es: 1.3, gc: 1.2),
            traderTipZh: "同步看 1 年与 5 年通胀预期分项，意外抬升常压制 NQ 并推高美债收益率。",
            forecast: "68.5",
            previous: "67.9",
            actual: nil,
            source: .forexfactory
        )

        let fomc = MacroEvent(
            id: "placeholder-fomc-rate",
            utcIso: MacroCalendar.utcIsoString(from: fomcDate),
            utcMs: fomcMs,
            dateBjt: tomorrowDate,
            timeBjt: "02:00",
            currency: .usd,
            rawTitle: "Federal Funds Rate",
            titleZh: "美联储利率决议",
            stars: 5,
            instruments: [.nq, .es, .gc],
            volatilityMult: VolatilityMultiplier(avg: 3.2, nq: 3.5, es: 3.3, gc: 2.8),
            traderTipZh: "02:00 声明首波常现假突破，02:30 鲍威尔发布会才决定日内主方向。",
            forecast: "4.25%",
            previous: "4.25%",
            actual: nil,
            source: .forexfactory
        )

        let cpiCluster = EventCluster(
            id: "cluster-\(todayDate)-2030-usd",
            utcIso: cpiHeadline.utcIso,
            utcMs: cpiMs,
            dateBjt: todayDate,
            timeBjt: "20:30",
            currency: .usd,
            maxStars: 5,
            maxMultAvg: 3.5,
            compactTitleZh: "美国CPI/核心CPI",
            instruments: [.nq, .es, .gc],
            eventIds: [cpiHeadline.id, cpiCore.id]
        )

        let michiganCluster = EventCluster(
            id: "cluster-\(todayDate)-2200-usd",
            utcIso: michigan.utcIso,
            utcMs: michiganMs,
            dateBjt: todayDate,
            timeBjt: "22:00",
            currency: .usd,
            maxStars: 3,
            maxMultAvg: 1.3,
            compactTitleZh: "密歇根消费者信心",
            instruments: [.nq, .es],
            eventIds: [michigan.id]
        )

        let fomcCluster = EventCluster(
            id: "cluster-\(tomorrowDate)-0200-usd",
            utcIso: fomc.utcIso,
            utcMs: fomcMs,
            dateBjt: tomorrowDate,
            timeBjt: "02:00",
            currency: .usd,
            maxStars: 5,
            maxMultAvg: 3.2,
            compactTitleZh: "美联储利率决议",
            instruments: [.nq, .es, .gc],
            eventIds: [fomc.id]
        )

        let sampleVolatility = MarketVolatilitySnapshot(
            asOfDate: todayDate,
            vix: CboeIndexReading(
                symbol: .vix,
                close: 24.6,
                changePct: 6.5,
                percentile1y: 86,
                tradeDate: todayDate
            ),
            vix9d: CboeIndexReading(
                symbol: .vix9d,
                close: 26.2,
                changePct: 9.8,
                percentile1y: 91,
                tradeDate: todayDate
            ),
            vxn: CboeIndexReading(
                symbol: .vxn,
                close: 31.7,
                changePct: 7.4,
                percentile1y: 89,
                tradeDate: todayDate
            ),
            gvz: CboeIndexReading(
                symbol: .gvz,
                close: 30.6,
                changePct: 3.2,
                percentile1y: 94,
                tradeDate: todayDate
            ),
            isTermStructureInverted: true,
            inversionSpread: 1.6,
            summaryZh: "短端波动率倒挂（VIX9D 高于 VIX +1.6），事件前注意收窄杠杆与防范滑点。"
        )

        let upcomingEarlyClose = SessionNotice(
            id: "notice-\(holidayDate)-early-close",
            kind: .earlyClose,
            dateBjt: holidayDate,
            stars: 4,
            titleZh: "美国阵亡将士纪念日（CME提前休市）",
            shortBadgeZh: "CME提前休市",
            nqEsScheduleZh: "次日 01:00 北京时间提前休市",
            gcScheduleZh: "次日 02:30 北京时间提前休市",
            liquidityNoteZh: "美股现金盘休市，欧盘后半段及美盘时段流动性显著偏薄，注意滑点。",
            affectedInstruments: [.nq, .es, .gc]
        )

        let todayBriefing = DayBriefing(
            dateBjt: todayDate,
            weekdayZh: todayWeekday,
            isWeekend: false,
            riskLevel: .extreme,
            riskBadgeZh: "5★ 极高波动",
            maxStars: 5,
            sessionStatusZh: "CME 正常交易 · 20:30 CPI 高危窗口",
            notices: [],
            clusters: [cpiCluster, michiganCluster],
            events: [cpiHeadline, cpiCore, michigan]
        )

        let tomorrowBriefing = DayBriefing(
            dateBjt: tomorrowDate,
            weekdayZh: tomorrowWeekday,
            isWeekend: false,
            riskLevel: .extreme,
            riskBadgeZh: "5★ 利率决议",
            maxStars: 5,
            sessionStatusZh: "CME 正常交易 · 凌晨 02:00 FOMC",
            notices: [],
            clusters: [fomcCluster],
            events: [fomc]
        )

        let holidayBriefing = DayBriefing(
            dateBjt: holidayDate,
            weekdayZh: holidayWeekday,
            isWeekend: false,
            riskLevel: .holidayThin,
            riskBadgeZh: "CME 提前休市",
            maxStars: 4,
            sessionStatusZh: "NQ/ES 次日 01:00 早收 · GC 次日 02:30 早收",
            notices: [upcomingEarlyClose],
            clusters: [],
            events: []
        )

        return FeedSnapshot(
            schemaVersion: 1,
            generatedAtUtc: MacroCalendar.utcIsoString(from: now),
            generatedAtBjt: "\(todayDate) \(MacroCalendar.bjtTimeString(from: now)) BJT",
            timezone: "Asia/Shanghai",
            focusInstruments: [.nq, .es, .gc],
            sources: SnapshotSourceMeta(
                primary: .forexfactory,
                secondary: .tradingview,
                fetchedAtUtc: MacroCalendar.utcIsoString(from: now),
                warnings: []
            ),
            marketVolatility: sampleVolatility,
            days: [todayBriefing, tomorrowBriefing, holidayBriefing],
            upcomingNotices: [upcomingEarlyClose]
        )
    }
}

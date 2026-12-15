import Foundation
import WidgetKit

public enum SnapshotStoreError: LocalizedError, Sendable {
    case missingURL
    case invalidURL(String)
    case httpStatus(Int)
    case invalidPayload(String)
    case networkFailure(String)

    public var errorDescription: String? {
        switch self {
        case .missingURL:
            return "请先在「设置」中配置 snapshot.json 的 HTTPS 地址"
        case .invalidURL(let raw):
            return "无效的 URL 地址：\(raw)（需以 https:// 开头）"
        case .httpStatus(let code):
            return "拉取快照失败，服务器返回 HTTP \(code)"
        case .invalidPayload(let detail):
            return "快照 JSON 解析失败：\(detail)"
        case .networkFailure(let detail):
            return "网络请求失败：\(detail)"
        }
    }
}

public enum SnapshotStore {
    public static let appGroupID = "group.com.macroradar.nqesgc"

    private enum Keys {
        static let snapshotData = "macroradar.snapshot.data.v1"
        static let snapshotURL = "macroradar.snapshot.url.v1"
        static let minStars = "macroradar.filter.minStars.v1"
        static let lastSyncTimestamp = "macroradar.sync.lastSuccess.v1"
        static let lastSyncError = "macroradar.sync.lastError.v1"
    }

    public static var sharedDefaults: UserDefaults {
        UserDefaults(suiteName: appGroupID) ?? .standard
    }

    public static var isUsingAppGroup: Bool {
        UserDefaults(suiteName: appGroupID) != nil
    }

    public static let defaultSnapshotURL = "https://yanghenu050108-spec.github.io/macro-radar-nq-es-gc/snapshot.json"

    public static func loadConfiguredURLString() -> String {
        if let saved = sharedDefaults.string(forKey: Keys.snapshotURL)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !saved.isEmpty {
            return saved
        }
        if let bundled = Bundle.main.object(forInfoDictionaryKey: "MacroRadarDefaultSnapshotURL") as? String {
            let trimmed = bundled.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                return trimmed
            }
        }
        return defaultSnapshotURL
    }

    public static func saveConfiguredURLString(_ rawValue: String) {
        let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        sharedDefaults.set(trimmed, forKey: Keys.snapshotURL)
        WidgetCenter.shared.reloadAllTimelines()
    }

    public static func loadMinStars() -> Int {
        let stored = sharedDefaults.integer(forKey: Keys.minStars)
        if stored >= 1 && stored <= 5 {
            return stored
        }
        return 3
    }

    public static func saveMinStars(_ stars: Int) {
        let clamped = max(1, min(5, stars))
        sharedDefaults.set(clamped, forKey: Keys.minStars)
        WidgetCenter.shared.reloadAllTimelines()
    }

    public static func loadLastSyncDate() -> Date? {
        let ts = sharedDefaults.double(forKey: Keys.lastSyncTimestamp)
        return ts > 0 ? Date(timeIntervalSince1970: ts) : nil
    }

    public static func loadLastSyncError() -> String? {
        sharedDefaults.string(forKey: Keys.lastSyncError)
    }

    public static func loadCachedSnapshot() -> FeedSnapshot? {
        guard let data = sharedDefaults.data(forKey: Keys.snapshotData) else {
            return nil
        }
        return try? FeedSnapshot.decode(from: data)
    }

    public static func saveCachedSnapshot(
        _ snapshot: FeedSnapshot,
        rawData: Data? = nil,
        reloadWidgets: Bool = true
    ) throws {
        let payload = try rawData ?? snapshot.encodeToData()
        sharedDefaults.set(payload, forKey: Keys.snapshotData)
        sharedDefaults.set(Date().timeIntervalSince1970, forKey: Keys.lastSyncTimestamp)
        sharedDefaults.removeObject(forKey: Keys.lastSyncError)
        if reloadWidgets {
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    public static func clearCache() {
        sharedDefaults.removeObject(forKey: Keys.snapshotData)
        sharedDefaults.removeObject(forKey: Keys.lastSyncTimestamp)
        sharedDefaults.removeObject(forKey: Keys.lastSyncError)
        WidgetCenter.shared.reloadAllTimelines()
    }

    private static let urlSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 10
        config.timeoutIntervalForResource = 10
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }()

    public static func fetchLatest(
        from urlString: String? = nil,
        reloadWidgets: Bool = true
    ) async throws -> FeedSnapshot {
        let resolvedRaw = (urlString ?? loadConfiguredURLString())
            .trimmingCharacters(in: .whitespacesAndNewlines)

        guard !resolvedRaw.isEmpty else {
            throw SnapshotStoreError.missingURL
        }
        guard let url = URL(string: resolvedRaw),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http",
              url.host != nil else {
            throw SnapshotStoreError.invalidURL(resolvedRaw)
        }

        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        request.httpMethod = "GET"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await urlSession.data(for: request)
        } catch {
            let failure = SnapshotStoreError.networkFailure(error.localizedDescription)
            sharedDefaults.set(failure.localizedDescription, forKey: Keys.lastSyncError)
            throw failure
        }

        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            let failure = SnapshotStoreError.httpStatus(http.statusCode)
            sharedDefaults.set(failure.localizedDescription, forKey: Keys.lastSyncError)
            throw failure
        }

        let snapshot: FeedSnapshot
        do {
            snapshot = try FeedSnapshot.decode(from: data)
        } catch {
            let failure = SnapshotStoreError.invalidPayload(error.localizedDescription)
            sharedDefaults.set(failure.localizedDescription, forKey: Keys.lastSyncError)
            throw failure
        }

        try saveCachedSnapshot(snapshot, rawData: data, reloadWidgets: reloadWidgets)
        return snapshot
    }
}

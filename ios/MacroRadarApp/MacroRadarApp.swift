import SwiftUI
import WidgetKit

public enum RadarTab: Hashable {
    case today
    case upcoming
    case settings
}

@MainActor
final class MacroRadarViewModel: ObservableObject {
    @Published var snapshot: FeedSnapshot
    @Published var isShowingDemoData: Bool
    @Published var isRefreshing: Bool = false
    @Published var configuredURL: String
    @Published var minStars: Int
    @Published var selectedTab: RadarTab = .today
    @Published var lastSyncDate: Date?
    @Published var statusBannerMessage: String?
    @Published var errorMessage: String?

    private let staleThresholdSeconds: TimeInterval = 10 * 60

    init() {
        let cached = SnapshotStore.loadCachedSnapshot()
        self.snapshot = cached ?? FeedSnapshot.placeholder
        self.isShowingDemoData = (cached == nil)
        self.configuredURL = SnapshotStore.loadConfiguredURLString()
        self.minStars = SnapshotStore.loadMinStars()
        self.lastSyncDate = SnapshotStore.loadLastSyncDate()
        self.errorMessage = SnapshotStore.loadLastSyncError()
    }

    var hasConfiguredURL: Bool {
        !configuredURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    func handleDeepLink(_ url: URL) {
        guard url.scheme?.lowercased() == "macroradar" else { return }
        switch url.host?.lowercased() {
        case "today", "", nil:
            selectedTab = .today
        case "upcoming", "holidays", "calendar":
            selectedTab = .upcoming
        case "settings":
            selectedTab = .settings
        default:
            selectedTab = .today
        }
    }

    func refreshOnLaunchIfNeeded() async {
        guard hasConfiguredURL else { return }
        await refresh(showStatusFeedback: false)
    }

    func refreshIfStale() async {
        guard hasConfiguredURL else { return }
        if let lastSyncDate, Date().timeIntervalSince(lastSyncDate) < staleThresholdSeconds {
            return
        }
        await refresh(showStatusFeedback: false)
    }

    func saveURLAndRefresh() async {
        let trimmed = configuredURL.trimmingCharacters(in: .whitespacesAndNewlines)
        configuredURL = trimmed
        SnapshotStore.saveConfiguredURLString(trimmed)
        await refresh(showStatusFeedback: true)
    }

    func updateMinStars(_ stars: Int) {
        let clamped = max(1, min(5, stars))
        minStars = clamped
        SnapshotStore.saveMinStars(clamped)
    }

    func refresh(showStatusFeedback: Bool = true) async {
        guard !isRefreshing else { return }
        isRefreshing = true
        if showStatusFeedback {
            statusBannerMessage = nil
        }
        defer { isRefreshing = false }

        do {
            let latest = try await SnapshotStore.fetchLatest(from: configuredURL)
            snapshot = latest
            isShowingDemoData = false
            lastSyncDate = SnapshotStore.loadLastSyncDate() ?? Date()
            errorMessage = nil
            if showStatusFeedback {
                statusBannerMessage = "已同步 \(latest.days.count) 天数据并刷新小组件（\(MacroCalendar.bjtTimeString()) BJT）"
            }
        } catch {
            errorMessage = error.localizedDescription
            if showStatusFeedback {
                statusBannerMessage = nil
            }
            if let cached = SnapshotStore.loadCachedSnapshot() {
                snapshot = cached
                isShowingDemoData = false
            }
        }
    }
}

@main
struct MacroRadarApp: App {
    @StateObject private var viewModel = MacroRadarViewModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ContentView(viewModel: viewModel)
                .preferredColorScheme(.dark)
                .tint(RadarPalette.warningAmber)
                .onOpenURL { url in
                    viewModel.handleDeepLink(url)
                }
                .task {
                    await viewModel.refreshOnLaunchIfNeeded()
                }
                .onChange(of: scenePhase) { _, newPhase in
                    if newPhase == .active {
                        Task {
                            await viewModel.refreshIfStale()
                        }
                    }
                }
        }
    }
}

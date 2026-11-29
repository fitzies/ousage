//
//  AppSettings.swift
//  ousage
//

import Combine
import Foundation

/// Providers this app has icons and menu bar items for. Which ones show is up to the usage server:
/// a provider appears when the server finds a login for it.
nonisolated enum Provider: String, CaseIterable, Codable, Identifiable, Sendable {
    case claude
    case codex
    case openCode
    case openRouter

    var id: String { rawValue }

    /// The `id` the usage server uses.
    init?(serverID: String) {
        switch serverID {
        case "claude": self = .claude
        case "codex": self = .codex
        case "opencode": self = .openCode
        case "openrouter": self = .openRouter
        default: return nil
        }
    }

    var title: String {
        switch self {
        case .claude: "Claude"
        case .codex: "Codex"
        case .openCode: "OpenCode Go"
        case .openRouter: "OpenRouter"
        }
    }

    var icon: String {
        switch self {
        case .claude: "ClaudeIcon"
        case .codex: "CodexIcon"
        case .openCode: "OpenCodeIcon"
        case .openRouter: "OpenRouterIcon"
        }
    }
}

nonisolated enum SystemMonitor: String, CaseIterable, Codable, Identifiable, Sendable {
    case network
    case disk

    var id: String { rawValue }

    var title: String {
        switch self {
        case .network: "Network"
        case .disk: "Disk"
        }
    }

    var detail: String {
        switch self {
        case .network: "Speed test download and upload"
        case .disk: "Read and write speed"
        }
    }

    var symbol: String {
        switch self {
        case .network: "network"
        case .disk: "internaldrive"
        }
    }
}

/// Where a menu bar item's value comes from; consecutive items from one source share an icon.
nonisolated enum MenuBarSource: Hashable, Sendable {
    case provider(Provider)
    case system(SystemMonitor)
}

nonisolated enum MenuBarItem: String, CaseIterable, Codable, Identifiable, Sendable {
    case claudeFiveHour
    case claudeWeekly
    case claudeFable
    case codexFiveHour
    case codexWeekly
    case codexMonthly
    case openCodeFiveHour
    case openCodeWeekly
    case openCodeMonthly
    case openRouterBalance
    case networkDownload
    case networkUpload
    case diskRead
    case diskWrite

    var id: String { rawValue }

    var source: MenuBarSource {
        switch self {
        case .claudeFiveHour, .claudeWeekly, .claudeFable: .provider(.claude)
        case .codexFiveHour, .codexWeekly, .codexMonthly: .provider(.codex)
        case .openCodeFiveHour, .openCodeWeekly, .openCodeMonthly: .provider(.openCode)
        case .openRouterBalance: .provider(.openRouter)
        case .networkDownload, .networkUpload: .system(.network)
        case .diskRead, .diskWrite: .system(.disk)
        }
    }

    /// The usage server's window `id`, for items that show a usage window.
    var windowID: String? {
        switch self {
        case .claudeFiveHour, .codexFiveHour, .openCodeFiveHour: "five_hour"
        case .claudeWeekly, .codexWeekly, .openCodeWeekly: "weekly"
        case .claudeFable: "weekly_fable"
        case .codexMonthly, .openCodeMonthly: "monthly"
        case .openRouterBalance, .networkDownload, .networkUpload, .diskRead, .diskWrite: nil
        }
    }

    /// Name used in Settings.
    var title: String {
        switch self {
        case .claudeFiveHour, .codexFiveHour, .openCodeFiveHour: "5h"
        case .claudeWeekly, .codexWeekly, .openCodeWeekly: "Week"
        case .claudeFable: "Fable"
        case .codexMonthly, .openCodeMonthly: "Month"
        case .openRouterBalance: "Balance"
        case .networkDownload: "Download"
        case .networkUpload: "Upload"
        case .diskRead: "Read"
        case .diskWrite: "Write"
        }
    }

    /// Prefix shown before the value in the menu bar.
    var shortLabel: String? {
        switch self {
        case .claudeFiveHour, .codexFiveHour, .openCodeFiveHour: "H"
        case .claudeWeekly, .codexWeekly, .openCodeWeekly: "W"
        case .claudeFable: "F"
        case .codexMonthly, .openCodeMonthly: "M"
        case .openRouterBalance: nil
        case .networkDownload: "↓"
        case .networkUpload: "↑"
        case .diskRead: "R"
        case .diskWrite: "W"
        }
    }

    static func items(for source: MenuBarSource) -> [MenuBarItem] {
        allCases.filter { $0.source == source }
    }
}

@MainActor
final class AppSettings: ObservableObject {
    /// Providers the usage server reports but that are turned off here, e.g. a plan you no longer pay for.
    @Published var hiddenProviders: Set<Provider> { didSet { save() } }
    @Published var enabledMonitors: Set<SystemMonitor> { didSet { save() } }
    @Published var menuBarItems: [MenuBarItem] { didSet { save() } }
    /// Labels typed in Settings, replacing an item's default prefix (e.g. "CW" instead of "W").
    @Published private(set) var menuBarLabels: [MenuBarItem: String] { didSet { save() } }
    @Published var showsMenuBarIcons: Bool { didSet { save() } }
    @Published var colorsMenuBarByPace: Bool { didSet { save() } }
    @Published var speedTestInterval: SpeedTestInterval { didSet { save() } }

    private let defaults: UserDefaults
    private static let key = "settings.v1"

    private struct Stored: Codable {
        var hiddenProviders: Set<Provider>
        var enabledMonitors: Set<SystemMonitor>
        var menuBarItems: [MenuBarItem]
        /// Optional so settings saved before custom labels existed still decode.
        var menuBarLabels: [String: String]?
        var showsMenuBarIcons: Bool
        var colorsMenuBarByPace: Bool
        /// Optional so settings saved before speed tests existed still decode.
        var speedTestInterval: SpeedTestInterval?

        init(
            hiddenProviders: Set<Provider> = [],
            enabledMonitors: Set<SystemMonitor>,
            menuBarItems: [MenuBarItem],
            menuBarLabels: [String: String]? = nil,
            showsMenuBarIcons: Bool,
            colorsMenuBarByPace: Bool,
            speedTestInterval: SpeedTestInterval?
        ) {
            self.hiddenProviders = hiddenProviders
            self.enabledMonitors = enabledMonitors
            self.menuBarItems = menuBarItems
            self.menuBarLabels = menuBarLabels
            self.showsMenuBarIcons = showsMenuBarIcons
            self.colorsMenuBarByPace = colorsMenuBarByPace
            self.speedTestInterval = speedTestInterval
        }

        /// Skips menu bar items that no longer exist (Grok's and Cursor's) instead of resetting everything.
        /// Settings saved before the usage server hold `enabledProviders` instead of `hiddenProviders`:
        /// providers that were turned off then start hidden.
        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            if let hidden = try container.decodeIfPresent([String].self, forKey: .hiddenProviders) {
                hiddenProviders = Set(hidden.compactMap(Provider.init(rawValue:)))
            } else if let enabled = try decoder.container(keyedBy: LegacyKeys.self).decodeIfPresent([String].self, forKey: .enabledProviders) {
                hiddenProviders = Set(Provider.allCases).subtracting(enabled.compactMap(Provider.init(rawValue:)))
            } else {
                hiddenProviders = []
            }
            enabledMonitors = Set(try container.decode([String].self, forKey: .enabledMonitors).compactMap(SystemMonitor.init(rawValue:)))
            menuBarItems = try container.decode([String].self, forKey: .menuBarItems).compactMap(MenuBarItem.init(rawValue:))
            menuBarLabels = try? container.decodeIfPresent([String: String].self, forKey: .menuBarLabels)
            showsMenuBarIcons = try container.decode(Bool.self, forKey: .showsMenuBarIcons)
            colorsMenuBarByPace = try container.decode(Bool.self, forKey: .colorsMenuBarByPace)
            speedTestInterval = try container.decodeIfPresent(SpeedTestInterval.self, forKey: .speedTestInterval)
        }

        private enum LegacyKeys: String, CodingKey {
            case enabledProviders
        }
    }

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults

        let stored = defaults.data(forKey: Self.key)
            .flatMap { try? JSONDecoder().decode(Stored.self, from: $0) }
            ?? Stored(
                enabledMonitors: [.network, .disk],
                menuBarItems: [.claudeFiveHour, .claudeWeekly],
                showsMenuBarIcons: false,
                colorsMenuBarByPace: true,
                speedTestInterval: .hour
            )

        hiddenProviders = stored.hiddenProviders
        enabledMonitors = stored.enabledMonitors
        menuBarItems = stored.menuBarItems
        // Labels for items that no longer exist (like Grok's) are dropped.
        menuBarLabels = (stored.menuBarLabels ?? [:]).reduce(into: [:]) { labels, entry in
            if let item = MenuBarItem(rawValue: entry.key) { labels[item] = entry.value }
        }
        showsMenuBarIcons = stored.showsMenuBarIcons
        colorsMenuBarByPace = stored.colorsMenuBarByPace
        speedTestInterval = stored.speedTestInterval ?? .hour
        save()
    }

    func isEnabled(_ monitor: SystemMonitor) -> Bool {
        enabledMonitors.contains(monitor)
    }

    func setEnabled(_ enabled: Bool, for monitor: SystemMonitor) {
        if enabled {
            enabledMonitors.insert(monitor)
        } else {
            enabledMonitors.remove(monitor)
            menuBarItems.removeAll { $0.source == .system(monitor) }
        }
    }

    func shows(_ provider: Provider) -> Bool {
        !hiddenProviders.contains(provider)
    }

    func setShown(_ shown: Bool, for provider: Provider) {
        if shown { hiddenProviders.remove(provider) } else { hiddenProviders.insert(provider) }
    }

    /// Whether a source can be shown: providers when the usage server reports them and they aren't hidden,
    /// monitors when they're on.
    func isAvailable(_ source: MenuBarSource, providers: Set<Provider>) -> Bool {
        switch source {
        case .provider(let provider): providers.contains(provider) && shows(provider)
        case .system(let monitor): enabledMonitors.contains(monitor)
        }
    }

    /// Items to draw, skipping any whose source isn't available. They come back when it is.
    func visibleMenuBarItems(providers: Set<Provider>) -> [MenuBarItem] {
        menuBarItems.filter { isAvailable($0.source, providers: providers) }
    }

    func toggleMenuBarItem(_ item: MenuBarItem) {
        if let index = menuBarItems.firstIndex(of: item) {
            menuBarItems.remove(at: index)
        } else {
            menuBarItems.append(item)
        }
    }

    /// The prefix drawn before an item's value: the custom label if one is set, else the default.
    func label(for item: MenuBarItem) -> String? {
        if let custom = menuBarLabels[item]?.trimmingCharacters(in: .whitespaces), !custom.isEmpty {
            return custom
        }
        return item.shortLabel
    }

    /// Clearing the text goes back to the default label.
    func setLabel(_ text: String, for item: MenuBarItem) {
        let label = String(text.filter { !$0.isNewline }.prefix(Self.maxLabelLength))
        if label.trimmingCharacters(in: .whitespaces).isEmpty {
            menuBarLabels[item] = nil
        } else {
            menuBarLabels[item] = label
        }
    }

    static let maxLabelLength = 6

    /// Places `item` where `target` is, shifting the rest along.
    func moveMenuBarItem(_ item: MenuBarItem, to target: MenuBarItem) {
        guard item != target,
              let from = menuBarItems.firstIndex(of: item),
              let to = menuBarItems.firstIndex(of: target) else { return }
        var items = menuBarItems
        items.remove(at: from)
        items.insert(item, at: to)
        menuBarItems = items
    }

    private func save() {
        let stored = Stored(
            hiddenProviders: hiddenProviders,
            enabledMonitors: enabledMonitors,
            menuBarItems: menuBarItems,
            menuBarLabels: Dictionary(uniqueKeysWithValues: menuBarLabels.map { ($0.key.rawValue, $0.value) }),
            showsMenuBarIcons: showsMenuBarIcons,
            colorsMenuBarByPace: colorsMenuBarByPace,
            speedTestInterval: speedTestInterval
        )
        if let data = try? JSONEncoder().encode(stored) {
            defaults.set(data, forKey: Self.key)
        }
    }
}

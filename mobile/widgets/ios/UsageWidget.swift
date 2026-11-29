import AppIntents
import SwiftUI
import WidgetKit

// ousage's widget: small, medium and large on the Home Screen, circular, rectangular and inline on the
// Lock Screen. Each fetches forge itself, so it updates with the app closed (while Tailscale is on).
// Design: the widget mockups approved on 2026-11-29.

struct UsageEntry: TimelineEntry {
  let date: Date
  let snapshot: UsageSnapshot?
  /// When forge last answered.
  let updatedAt: Date?
  /// forge couldn't be reached for this timeline, so the snapshot is the cached one.
  let offline: Bool
}

struct UsageTimelineProvider: TimelineProvider {
  func placeholder(in context: Context) -> UsageEntry {
    UsageEntry(date: Date(), snapshot: .sample, updatedAt: Date(), offline: false)
  }

  func getSnapshot(in context: Context, completion: @escaping (UsageEntry) -> Void) {
    if context.isPreview, UsageCache.load() == nil {
      completion(placeholder(in: context))
      return
    }
    let cached = UsageCache.load()
    completion(UsageEntry(date: Date(), snapshot: cached?.snapshot ?? .sample, updatedAt: cached?.savedAt, offline: false))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<UsageEntry>) -> Void) {
    Task {
      let now = Date()
      var snapshot: UsageSnapshot?
      var updatedAt: Date?
      var offline = false
      if let fresh = try? await UsageCache.fetch() {
        snapshot = fresh
        updatedAt = now
      } else {
        let cached = UsageCache.load()
        snapshot = cached?.snapshot
        updatedAt = cached?.savedAt
        offline = true
      }
      // An entry every 5 minutes keeps countdowns and rollovers moving between fetches.
      let entries = (0..<6).map { step in
        UsageEntry(date: now.addingTimeInterval(Double(step) * 300), snapshot: snapshot, updatedAt: updatedAt, offline: offline)
      }
      completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(15 * 60))))
    }
  }
}

/// The ↻ button on the medium and large widgets: forge fetches every provider, then the widgets reload.
@available(iOS 17.0, *)
struct RefreshUsageIntent: AppIntent {
  static var title: LocalizedStringResource = "Refresh usage"
  static var description = IntentDescription("Asks forge to fetch every provider's usage now.")

  func perform() async throws -> some IntentResult {
    _ = try? await UsageCache.fetch(refresh: true)
    return .result()
  }
}

struct UsageWidget: Widget {
  let kind = "OusageUsage"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: UsageTimelineProvider()) { entry in
      UsageWidgetView(entry: entry)
    }
    .configurationDisplayName("Usage")
    .description("The limit closest to running out, and every provider's windows.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline])
  }
}

// MARK: - Views

struct UsageWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: UsageEntry

  var body: some View {
    content
      .widgetBackground()
  }

  @ViewBuilder private var content: some View {
    let now = entry.date
    if let snapshot = entry.snapshot, let headline = snapshot.headline(at: now) {
      switch family {
      case .systemSmall: SmallView(provider: headline.provider, window: headline.window, now: now)
      case .systemMedium: MediumView(provider: headline.provider, window: headline.window, now: now)
      case .systemLarge: LargeView(snapshot: snapshot, provider: headline.provider, window: headline.window, entry: entry)
      case .accessoryCircular: CircularView(window: headline.window)
      case .accessoryRectangular: RectangularView(provider: headline.provider, now: now)
      case .accessoryInline: InlineView(window: headline.window, now: now)
      default: SmallView(provider: headline.provider, window: headline.window, now: now)
      }
    } else {
      EmptyStateView(hasSnapshot: entry.snapshot != nil, family: family)
    }
  }
}

private struct SmallView: View {
  let provider: ProviderUsage
  let window: UsageWindow
  let now: Date

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ProviderTitle(provider: provider, text: headlineName(provider, window, compact: true), size: 14)
      BigPercent(window: window, now: now, size: 50).padding(.top, 6)
      if let delta = window.paceDelta(at: now) {
        Text(delta).font(.dm(13)).foregroundStyle(.secondary).padding(.top, 1)
      }
      Spacer(minLength: 6)
      UsageBar(window: window, now: now, tint: .tint(provider.id), height: 6)
      if let reset = window.countdown(at: now) {
        Text("resets in \(reset)").font(.dm(12)).foregroundStyle(.secondary).padding(.top, 6)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

private struct MediumView: View {
  let provider: ProviderUsage
  let window: UsageWindow
  let now: Date

  var body: some View {
    HStack(alignment: .top, spacing: 16) {
      VStack(alignment: .leading, spacing: 0) {
        ProviderTitle(provider: provider, text: headlineName(provider, window, compact: true), size: 14)
        BigPercent(window: window, now: now, size: 48).padding(.top, 6)
        VStack(alignment: .leading, spacing: 1) {
          if let delta = window.paceDelta(at: now) { Text(delta) }
          if let reset = window.countdown(at: now) { Text("resets in \(reset)") }
        }
        .font(.dm(13)).foregroundStyle(.secondary).padding(.top, 3)
      }
      .frame(width: 128, alignment: .leading)

      VStack(alignment: .leading, spacing: 0) {
        HStack {
          Text(provider.plan ?? provider.name).font(.dm(12)).foregroundStyle(.secondary)
          Spacer()
          RefreshButton()
        }
        Spacer(minLength: 4)
        VStack(spacing: 10) {
          ForEach(provider.windows.prefix(3)) { raw in
            WindowRow(window: raw.rolledOver(at: now), now: now, tint: .tint(provider.id), compact: true)
          }
        }
        Spacer(minLength: 0)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

private struct LargeView: View {
  let snapshot: UsageSnapshot
  let provider: ProviderUsage
  let window: UsageWindow
  let entry: UsageEntry

  /// The large widget fits about six rows below the headline; providers past that are left out.
  private var sections: [ProviderUsage] {
    var rows = 0
    return snapshot.shown.filter { provider in
      let height = max(1, provider.windows.count + (provider.balance == nil ? 0 : 1))
      guard rows + height <= 6 else { return false }
      rows += height
      return true
    }
  }

  var body: some View {
    let now = entry.date
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top) {
        VStack(alignment: .leading, spacing: 0) {
          BigPercent(window: window, now: now, size: 46)
          ProviderTitle(provider: provider, text: headlineName(provider, window), size: 15).padding(.top, 3)
          Text([window.paceDelta(at: now), window.countdown(at: now).map { "resets in \($0)" }].compactMap { $0 }.joined(separator: " · "))
            .font(.dm(13)).foregroundStyle(.secondary).padding(.top, 2)
        }
        Spacer()
        RefreshButton()
      }

      ForEach(sections) { section in
        Divider().padding(.vertical, 9)
        if section.windows.isEmpty, let balance = section.balance {
          HStack {
            ProviderTitle(provider: section, text: section.name, size: 14)
            Spacer()
            Text(balance.formatted).font(.dm(15, .semibold))
          }
        } else {
          VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 5) {
              ProviderTitle(provider: section, text: section.name, size: 14)
              if let plan = section.plan { Text(plan).font(.dm(12)).foregroundStyle(.secondary) }
            }
            ForEach(section.windows) { raw in
              WindowRow(window: raw.rolledOver(at: now), now: now, tint: .tint(section.id), compact: false)
            }
            if let balance = section.balance {
              HStack { Text("Balance").font(.dm(14)); Spacer(); Text(balance.formatted).font(.dm(14, .semibold)) }
            }
          }
        }
      }

      Spacer(minLength: 4)
      UpdatedLine(entry: entry)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

private struct CircularView: View {
  let window: UsageWindow

  var body: some View {
    Gauge(value: window.used, in: 0...100) {
      Text(window.compactLabel)
    } currentValueLabel: {
      Text("\(Int(window.used.rounded()))").font(.dm(18, .semibold))
    }
    .gaugeStyle(.accessoryCircularCapacity)
    .widgetAccentable()
  }
}

private struct RectangularView: View {
  let provider: ProviderUsage
  let now: Date

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      ProviderTitle(provider: provider, text: provider.name, size: 13, tinted: false)
      ForEach(provider.windows.prefix(2)) { raw in
        let window = raw.rolledOver(at: now)
        HStack(spacing: 6) {
          Text(window.compactLabel).font(.dm(12)).frame(width: 36, alignment: .leading).lineLimit(1)
          ProgressView(value: window.used, total: 100).progressViewStyle(.linear).widgetAccentable()
          Text("\(Int(window.used.rounded()))%").font(.dm(12, .semibold)).frame(width: 32, alignment: .trailing)
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

private struct InlineView: View {
  let window: UsageWindow
  let now: Date

  var body: some View {
    let reset = window.countdown(at: now).map { " · resets \($0)" } ?? ""
    Text("\(window.compactLabel) \(Int(window.used.rounded()))%\(reset)")
  }
}

private struct EmptyStateView: View {
  let hasSnapshot: Bool
  let family: WidgetFamily

  var body: some View {
    let text = hasSnapshot ? "Nothing to show. Choose providers in the app." : "Can't reach \(UsageServer.name) yet. Is Tailscale on?"
    if family == .accessoryInline {
      Text("ousage: no usage yet")
    } else {
      Text(text).font(.dm(13)).foregroundStyle(.secondary).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
  }
}

// MARK: - Pieces

private struct ProviderTitle: View {
  let provider: ProviderUsage
  let text: String
  let size: CGFloat
  var tinted = true

  var body: some View {
    HStack(spacing: 5) {
      if let asset = ProviderAsset.name(provider.id) {
        Image(asset).renderingMode(.template).resizable().scaledToFit()
          .frame(width: size, height: size)
          .foregroundStyle(tinted ? Color.tint(provider.id) : .primary)
          .widgetAccentable()
      }
      Text(text).font(.dm(size, .semibold)).lineLimit(1)
    }
  }
}

private struct BigPercent: View {
  let window: UsageWindow
  let now: Date
  let size: CGFloat

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 2) {
      Text("\(Int(window.used.rounded()))")
        .font(.dm(size, .semibold))
        .kerning(-size * 0.04)
        .foregroundStyle(window.pace(at: now) == .ahead ? Color.usageWarning : .primary)
      Text("%").font(.dm(size * 0.42, .medium)).foregroundStyle(.secondary)
    }
    .lineLimit(1)
    .minimumScaleFactor(0.7)
  }
}

private struct WindowRow: View {
  let window: UsageWindow
  let now: Date
  let tint: Color
  let compact: Bool

  var body: some View {
    let target = window.paceAllowance(at: now)
    VStack(spacing: compact ? 4 : 5) {
      HStack(alignment: .firstTextBaseline, spacing: 5) {
        Text(window.compactLabel).font(.dm(compact ? 13 : 14)).lineLimit(1)
        Spacer(minLength: 4)
        Text("\(Int(window.used.rounded()))%")
          .font(.dm(compact ? 13 : 14, .semibold))
          .foregroundStyle(window.pace(at: now) == .ahead ? Color.usageWarning : .primary)
        if let target { Text("/ \(Int(target.rounded()))%").font(.dm(12)).foregroundStyle(.secondary) }
        if !compact, let reset = window.countdown(at: now) {
          Text("· \(reset)").font(.dm(12)).foregroundStyle(.secondary)
        }
      }
      UsageBar(window: window, now: now, tint: tint, height: compact ? 5 : 6)
    }
  }
}

/// A thick bar with a tick where an even pace would be now.
private struct UsageBar: View {
  let window: UsageWindow
  let now: Date
  let tint: Color
  let height: CGFloat

  var body: some View {
    let target = window.paceAllowance(at: now)
    GeometryReader { geometry in
      let width = geometry.size.width
      ZStack(alignment: .leading) {
        Capsule().fill(Color.primary.opacity(0.14))
        Capsule().fill(tint).frame(width: max(window.used > 0 ? height : 0, width * window.used / 100)).widgetAccentable()
        if let target {
          RoundedRectangle(cornerRadius: 1)
            .fill(Color.primary.opacity(0.6))
            .frame(width: 2, height: height + 6)
            .offset(x: min(width - 2, max(0, width * target / 100 - 1)))
        }
      }
    }
    .frame(height: height)
  }
}

private struct RefreshButton: View {
  var body: some View {
    if #available(iOS 17.0, *) {
      Button(intent: RefreshUsageIntent()) {
        Image(systemName: "arrow.clockwise").font(.system(size: 13, weight: .semibold)).foregroundStyle(.secondary)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Refresh usage")
    }
  }
}

private struct UpdatedLine: View {
  let entry: UsageEntry

  var body: some View {
    let time = entry.updatedAt.map { $0.formatted(date: .omitted, time: .shortened) } ?? "—"
    Text(entry.offline ? "Can't reach \(UsageServer.name) · from \(time)" : "\(UsageServer.name) · updated \(time)")
      .font(.dm(11))
      .foregroundStyle(entry.offline ? Color.usageWarning : .secondary)
      .frame(maxWidth: .infinity)
  }
}

// MARK: - Style

enum ProviderAsset {
  static func name(_ id: String) -> String? {
    switch id {
    case "claude": "ClaudeIcon"
    case "codex": "CodexIcon"
    case "opencode": "OpenCodeIcon"
    case "openrouter": "OpenRouterIcon"
    default: nil
    }
  }
}

extension Color {
  /// Brand colours, matching the app and the Mac app.
  static func tint(_ id: String) -> Color {
    switch id {
    case "claude": Color(red: 0.851, green: 0.471, blue: 0.341)
    case "codex": Color(red: 0.059, green: 0.639, blue: 0.522)
    case "opencode": Color(red: 0.251, green: 0.561, blue: 0.949)
    case "openrouter": Color(red: 0.549, green: 0.380, blue: 0.851)
    default: Color(red: 0.557, green: 0.557, blue: 0.576)
    }
  }

  /// Ahead of pace: the one warning colour.
  static let usageWarning = Color(red: 1, green: 0.584, blue: 0)

  static let widgetSurface = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.11, green: 0.11, blue: 0.118, alpha: 1) : .white })
}

extension Font {
  /// DM Sans, bundled in the widget extension (UIAppFonts).
  static func dm(_ size: CGFloat, _ weight: Weight = .regular) -> Font {
    switch weight {
    case .semibold, .bold, .heavy, .black: .custom("DMSans-SemiBold", size: size)
    case .medium: .custom("DMSans-Medium", size: size)
    default: .custom("DMSans-Regular", size: size)
    }
  }
}

private extension View {
  @ViewBuilder func widgetBackground() -> some View {
    if #available(iOS 17.0, *) {
      containerBackground(for: .widget) { Color.widgetSurface }
    } else {
      padding().background(Color.widgetSurface)
    }
  }
}

// MARK: - Sample (widget gallery, before the first fetch)

extension UsageSnapshot {
  static var sample: UsageSnapshot {
    let now = Date()
    func window(_ id: String, _ label: String, _ short: String, _ used: Double, _ minutes: Double, resetsIn: Double) -> UsageWindow {
      UsageWindow(id: id, label: label, shortLabel: short, usedPercent: used, windowMinutes: minutes, resetsAt: now.addingTimeInterval(resetsIn))
    }
    return UsageSnapshot(host: "forge", generatedAt: now, providers: [
      ProviderUsage(id: "claude", name: "Claude", plan: "Max 5x", fetchedAt: now, error: nil, windows: [
        window("five_hour", "5-hour", "5h", 52, 300, resetsIn: 3 * 3600 + 600),
        window("weekly", "Weekly", "Week", 88, 10_080, resetsIn: 12 * 3600 + 1200),
        window("weekly_fable", "Weekly · Fable", "Fable", 88, 10_080, resetsIn: 12 * 3600 + 1200),
      ], balance: nil, hidden: false),
      ProviderUsage(id: "openrouter", name: "OpenRouter", plan: nil, fetchedAt: now, error: nil, windows: [],
                    balance: Balance(amount: 2.39, currency: "USD"), hidden: false),
    ])
  }
}

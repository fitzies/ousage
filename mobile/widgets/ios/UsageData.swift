import Foundation
import WidgetKit

// The usage server's snapshot (server/src/types.ts) and the maths the widgets draw from.
// Pace, rollover and the headline follow the app's src/lib/usage.ts and the Mac app's UsageWindow.swift.

enum UsageServer {
  static let url = URL(string: "https://forge.tail927e86.ts.net:8740")!
  static var name: String { url.host?.split(separator: ".").first.map(String.init) ?? "forge" }
}

struct UsageSnapshot: Codable {
  let host: String
  let generatedAt: Date
  let providers: [ProviderUsage]

  /// Providers not hidden in the app's Providers sheet, in its order.
  var shown: [ProviderUsage] { providers.filter { $0.hidden != true } }
}

struct ProviderUsage: Codable, Identifiable {
  let id: String
  let name: String
  let plan: String?
  let fetchedAt: Date?
  let error: String?
  let windows: [UsageWindow]
  let balance: Balance?
  let hidden: Bool?
}

struct UsageWindow: Codable, Identifiable {
  let id: String
  let label: String
  let shortLabel: String?
  let usedPercent: Double
  let windowMinutes: Double?
  let resetsAt: Date?

  var compactLabel: String { shortLabel ?? label }
  var used: Double { min(100, max(0, usedPercent)) }
}

struct Balance: Codable {
  let amount: Double
  let currency: String

  var formatted: String {
    amount.formatted(.currency(code: currency).precision(.fractionLength(2)).locale(Locale(identifier: "en_US")))
  }
}

enum Pace { case on, near, ahead, neutral }

extension UsageWindow {
  /// A window whose reset has passed shows 0%. Fixed-cadence windows move to their next reset;
  /// the 5-hour one only starts again on next use, so its next reset isn't known.
  func rolledOver(at now: Date) -> UsageWindow {
    guard let resetsAt, resetsAt <= now else { return self }
    var next: Date? = nil
    if let minutes = windowMinutes, minutes > 302 {
      let period = minutes * 60
      next = resetsAt.addingTimeInterval((floor(now.timeIntervalSince(resetsAt) / period) + 1) * period)
    }
    return UsageWindow(id: id, label: label, shortLabel: shortLabel, usedPercent: 0, windowMinutes: windowMinutes, resetsAt: next)
  }

  /// How much of the window would be used by now at an even pace, 0–100.
  func paceAllowance(at now: Date) -> Double? {
    guard let resetsAt, let minutes = windowMinutes, minutes > 0 else { return nil }
    let length = minutes * 60
    let elapsed = max(0, min(length, length - max(0, resetsAt.timeIntervalSince(now))))
    return elapsed / length * 100
  }

  func pace(at now: Date) -> Pace {
    guard let expected = paceAllowance(at: now) else {
      if used >= 90 { return .ahead }
      if used >= 80 { return .near }
      return .neutral
    }
    let allowed = expected + ((windowMinutes ?? 0) <= 302 ? 5 : 3)
    if used <= allowed { return .on }
    if used <= allowed + 10 { return .near }
    return .ahead
  }

  /// "6% under pace", "16% over pace" or "on pace".
  func paceDelta(at now: Date) -> String? {
    guard let expected = paceAllowance(at: now) else { return nil }
    let delta = Int((used - expected).rounded())
    if delta > 2 { return "\(delta)% over pace" }
    if delta < -2 { return "\(-delta)% under pace" }
    return "on pace"
  }

  /// "4h 38m", "2d 10h" or "12m".
  func countdown(at now: Date) -> String? {
    guard let resetsAt else { return nil }
    let minutes = max(0, Int(ceil(resetsAt.timeIntervalSince(now) / 60)))
    let days = minutes / 1440, hours = (minutes % 1440) / 60
    if days > 0 { return "\(days)d \(hours)h" }
    if hours > 0 { return "\(hours)h \(minutes % 60)m" }
    return "\(minutes)m"
  }

  /// Ahead of pace counts double, so a window running hot outranks a fuller one that's on track.
  func urgency(at now: Date) -> Double {
    (paceAllowance(at: now).map { used - $0 } ?? 0) * 2 + used
  }
}

extension UsageSnapshot {
  /// The window closest to its limit across the shown providers.
  func headline(at now: Date) -> (provider: ProviderUsage, window: UsageWindow)? {
    var best: (provider: ProviderUsage, window: UsageWindow, score: Double)?
    for provider in shown {
      for raw in provider.windows {
        let window = raw.rolledOver(at: now)
        let score = window.urgency(at: now)
        if best == nil || score > best!.score { best = (provider, window, score) }
      }
    }
    return best.map { ($0.provider, $0.window) }
  }
}

/// "Claude 5h", for tight spaces; "Claude 5-hour", "Claude weekly", "Claude Fable weekly" otherwise.
func headlineName(_ provider: ProviderUsage, _ window: UsageWindow, compact: Bool = false) -> String {
  if compact { return "\(provider.name) \(window.compactLabel)" }
  switch window.id {
  case "weekly": return "\(provider.name) weekly"
  case "monthly": return "\(provider.name) monthly"
  case "five_hour": return "\(provider.name) 5-hour"
  default:
    if window.id.hasPrefix("weekly_") { return "\(provider.name) \(window.compactLabel) weekly" }
    return "\(provider.name) \(window.label.lowercased())"
  }
}

// MARK: - Fetching and the shared cache

/// The last snapshot lives in the app group, shared with the app (src/lib/widgets.ts writes it too),
/// so a widget has something to show when forge can't be reached.
enum UsageCache {
  static let fileName = "ousage-snapshot.json"

  static var fileURL: URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "ExpoWidgetsAppGroupIdentifier") as? String,
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return container.appendingPathComponent("ExpoWidgets", isDirectory: true).appendingPathComponent(fileName)
  }

  /// The cached snapshot and when it was saved.
  static func load() -> (snapshot: UsageSnapshot, savedAt: Date)? {
    guard let url = fileURL, let data = try? Data(contentsOf: url), let snapshot = try? decode(data) else { return nil }
    let savedAt = (try? FileManager.default.attributesOfItem(atPath: url.path)[.modificationDate] as? Date) ?? snapshot.generatedAt
    return (snapshot, savedAt)
  }

  static func save(_ data: Data) {
    guard let url = fileURL else { return }
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? data.write(to: url, options: .atomic)
  }

  static func decode(_ data: Data) throws -> UsageSnapshot {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .custom { decoder in
      let text = try decoder.singleValueContainer().decode(String.self)
      if let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
      if let date = try? Date(text, strategy: Date.ISO8601FormatStyle()) { return date }
      throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Not an ISO 8601 date: \(text)"))
    }
    return try decoder.decode(UsageSnapshot.self, from: data)
  }

  /// `GET /usage`, or `POST /refresh` to have forge fetch every provider first. Saves the result.
  static func fetch(refresh: Bool = false) async throws -> UsageSnapshot {
    var request = URLRequest(url: UsageServer.url.appendingPathComponent(refresh ? "refresh" : "usage"))
    request.httpMethod = refresh ? "POST" : "GET"
    request.timeoutInterval = refresh ? 25 : 10
    request.cachePolicy = .reloadIgnoringLocalCacheData
    let (data, response) = try await URLSession.shared.data(for: request)
    guard let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else {
      throw URLError(.badServerResponse)
    }
    let snapshot = try decode(data)
    save(data)
    return snapshot
  }
}

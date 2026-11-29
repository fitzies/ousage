//
//  UsageServer.swift
//  ousage
//
//  Usage comes from the ousage server on forge (see server/), not from this Mac.
//  The server finds the logins, fetches every provider and serves one snapshot.
//

import Combine
import Foundation

/// The document at `GET /usage`. Matches `Snapshot` in server/src/types.ts.
nonisolated struct UsageSnapshot: Decodable, Sendable {
    let host: String
    let generatedAt: Date
    let providers: [ProviderUsage]
}

/// One provider the server found a login for.
nonisolated struct ProviderUsage: Decodable, Sendable, Identifiable {
    let id: String
    let name: String
    let plan: String?
    /// Where the server found the login, for example "Claude Code login".
    let source: String
    /// Time of the last successful fetch on the server.
    let fetchedAt: Date?
    /// Why the server's latest fetch failed. The windows then hold the last good values.
    let error: String?
    let windows: [ProviderWindow]
    let balance: ProviderBalance?
    /// Turned off in the Providers settings of this app or the iPhone app. Older servers don't send it.
    let hidden: Bool?

    var isHidden: Bool { hidden == true }

    /// Nil for providers this version of the app doesn't know yet.
    var provider: Provider? { Provider(serverID: id) }

    func window(_ id: String) -> UsageWindow? {
        windows.first { $0.id == id }?.usage()
    }
}

/// `id` is the same across providers: `five_hour`, `weekly`, `monthly`, or `weekly_<model>`.
nonisolated struct ProviderWindow: Decodable, Sendable, Identifiable {
    let id: String
    let label: String
    let shortLabel: String?
    let usedPercent: Double
    let windowMinutes: Double?
    let resetsAt: Date?

    var compactLabel: String { shortLabel ?? label }

    /// Rolled over, so a snapshot cached before a reset shows 0%.
    func usage(now: Date = Date()) -> UsageWindow {
        UsageWindow(usedPercent: usedPercent, windowMinutes: windowMinutes ?? 0, resetsAt: resetsAt).rolledOver(now: now)
    }
}

nonisolated struct ProviderBalance: Decodable, Sendable {
    let amount: Double
    let currency: String

    var formatted: String { amount.formatted(.currency(code: currency).precision(.fractionLength(2))) }
}

nonisolated enum UsageSnapshotDecoder {
    /// The server writes ISO 8601 dates with milliseconds.
    static func decode(_ data: Data) throws -> UsageSnapshot {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let text = try container.decode(String.self)
            if let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
            if let date = try? Date(text, strategy: Date.ISO8601FormatStyle()) { return date }
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Expected an ISO 8601 date, got \(text)")
        }
        return try decoder.decode(UsageSnapshot.self, from: data)
    }
}

@MainActor
final class UsageServerStore: ObservableObject {
    static let defaultServerURL = "https://forge.tail927e86.ts.net:8740"
    private static let serverURLKey = "usageServerURL"

    @Published private(set) var snapshot: UsageSnapshot?
    @Published private(set) var isRefreshing = false
    /// Why the server can't be reached right now. The snapshot then holds the last values it sent.
    @Published private(set) var message: String?
    @Published private(set) var lastContact: Date?
    @Published private(set) var serverURL: String

    private var pollingTask: Task<Void, Never>?

    /// The server fetches each provider every 2–10 minutes, so checking it every minute is enough.
    private static let pollInterval: UInt64 = 60

    init() {
        serverURL = UserDefaults.standard.string(forKey: Self.serverURLKey) ?? Self.defaultServerURL
        // Show the last snapshot straight away, even before the server answers (or when it can't).
        if let data = try? Data(contentsOf: Self.cacheURL) {
            snapshot = try? UsageSnapshotDecoder.decode(data)
        }
    }

    var providers: [ProviderUsage] { snapshot?.providers ?? [] }

    /// Providers the server reports as shown that this app can draw.
    var availableProviders: Set<Provider> { Set(providers.filter { !$0.isHidden }.compactMap(\.provider)) }

    func usage(for provider: Provider) -> ProviderUsage? {
        providers.first { $0.provider == provider }
    }

    func start() {
        guard pollingTask == nil else { return }

        pollingTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.load(refresh: false)
                try? await Task.sleep(nanoseconds: Self.pollInterval * 1_000_000_000)
            }
        }
    }

    /// Asks the server to fetch every provider now, then shows the result.
    func refreshNow() {
        Task { [weak self] in
            await self?.load(refresh: true)
        }
    }

    func refreshIfStale() {
        guard let lastContact, Date().timeIntervalSince(lastContact) < 30 else {
            Task { [weak self] in await self?.load(refresh: false) }
            return
        }
    }

    /// Shows or hides a provider everywhere: saved on the usage server, which the iPhone app and widgets read too.
    func setShown(_ shown: Bool, for providerID: String) {
        guard let snapshot else { return }
        var hidden = Set(snapshot.providers.filter(\.isHidden).map(\.id))
        if shown { hidden.remove(providerID) } else { hidden.insert(providerID) }
        let body = ["order": snapshot.providers.map(\.id), "hidden": hidden.sorted()]
        Task { [weak self] in await self?.savePreferences(body) }
    }

    private func savePreferences(_ body: [String: [String]]) async {
        guard let base = URL(string: serverURL), base.scheme != nil, base.host != nil else { return }
        var request = URLRequest(url: base.appendingPathComponent("preferences"))
        request.httpMethod = "PUT"
        request.timeoutInterval = 10
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONEncoder().encode(body)

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let status = (response as? HTTPURLResponse)?.statusCode else { throw UsageServerError.invalidResponse }
            guard (200..<300).contains(status) else { throw UsageServerError.http(status) }
            try accept(data)
        } catch {
            message = "Couldn’t save: \(describe(error, host: base.host ?? serverURL))"
        }
    }

    /// Takes a snapshot the server sent: shows it and caches it.
    private func accept(_ data: Data) throws {
        let decoded: UsageSnapshot
        do {
            decoded = try UsageSnapshotDecoder.decode(data)
        } catch {
            throw UsageServerError.invalidResponse
        }
        snapshot = decoded
        lastContact = Date()
        message = nil
        try? FileManager.default.createDirectory(at: Self.cacheURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: Self.cacheURL, options: .atomic)
    }

    func setServerURL(_ url: String) {
        let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
        serverURL = trimmed.isEmpty ? Self.defaultServerURL : trimmed
        UserDefaults.standard.set(serverURL, forKey: Self.serverURLKey)
        lastContact = nil
        Task { [weak self] in await self?.load(refresh: false) }
    }

    private func load(refresh: Bool) async {
        guard !isRefreshing else { return }
        guard let base = URL(string: serverURL), base.scheme != nil, base.host != nil else {
            message = "The server address isn’t a valid URL."
            return
        }

        isRefreshing = true
        defer { isRefreshing = false }

        var request = URLRequest(url: base.appendingPathComponent(refresh ? "refresh" : "usage"))
        request.httpMethod = refresh ? "POST" : "GET"
        // A refresh waits for the providers, which can take up to 20 seconds.
        request.timeoutInterval = refresh ? 30 : 10
        request.cachePolicy = .reloadIgnoringLocalCacheData

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let status = (response as? HTTPURLResponse)?.statusCode else {
                throw UsageServerError.invalidResponse
            }
            guard (200..<300).contains(status) else { throw UsageServerError.http(status) }
            try accept(data)
        } catch {
            message = describe(error, host: base.host ?? serverURL)
        }
    }

    private func describe(_ error: Error, host: String) -> String {
        let name = host.split(separator: ".").first.map(String.init) ?? host
        if let error = error as? UsageServerError {
            switch error {
            case .http(let status): return "The usage server on \(name) returned HTTP \(status)."
            case .invalidResponse: return "The usage server on \(name) sent usage this version of ousage can’t read."
            }
        }
        if let error = error as? URLError {
            switch error.code {
            case .notConnectedToInternet, .networkConnectionLost:
                return "Not connected to the internet."
            case .cannotFindHost, .cannotConnectToHost, .timedOut, .dnsLookupFailed:
                return "Can’t reach \(name). Is Tailscale connected?"
            default:
                break
            }
        }
        return "Can’t reach \(name): \(error.localizedDescription)"
    }

    private static var cacheURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/ousage/server-snapshot.json")
    }
}

private nonisolated enum UsageServerError: Error {
    case http(Int)
    case invalidResponse
}

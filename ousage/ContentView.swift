//
//  ContentView.swift
//  ousage
//
//  Created by Oli Fitzgerald on 23/8/26.
//

import AppKit
import SwiftUI

struct ContentView: View {
    @ObservedObject var settings: AppSettings
    @ObservedObject var usage: UsageServerStore
    @ObservedObject var diskMonitor: DiskSpeedMonitor
    @ObservedObject var speedTest: NetworkSpeedTest
    let openSettings: () -> Void

    /// Design exploration: which popover layout to show (see Designs/DesignVariant.swift).
    @AppStorage(DesignVariant.storageKey) private var designVariant = DesignVariant.list

    var body: some View {
        if designVariant == .classic {
            classicBody
        } else {
            DesignVariantView(variant: designVariant, model: designModel)
        }
    }

    private var designModel: PopoverModel {
        .live(
            settings: settings,
            usage: usage,
            disk: diskMonitor,
            speedTest: speedTest,
            openSettings: openSettings
        )
    }

    private var classicBody: some View {
        let model = designModel

        return VStack(spacing: 16) {
            ForEach(model.providers) { panel in
                ClassicProviderSection(panel: panel)
            }
            if settings.enabledMonitors.contains(.network) {
                NetworkSection(speedTest: speedTest)
            }
            if settings.enabledMonitors.contains(.disk) {
                DiskSection(sample: diskMonitor.disk)
            }
            if let notice = model.notice {
                Group {
                    if notice.isWarning {
                        WarningText(notice.text)
                    } else {
                        PlaceholderText(notice.text)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 2)
            }
        }
        .padding(14)
        .overlay(alignment: .topTrailing) {
            HStack(spacing: 10) {
                Button(action: model.refresh) {
                    Image(systemName: "arrow.clockwise")
                }
                .disabled(model.isRefreshing)
                .help("Refresh usage")
                .accessibilityLabel("Refresh usage")

                Button(action: openSettings) {
                    Image(systemName: "gearshape")
                }
                .keyboardShortcut(",", modifiers: .command)
                .help("Settings")
                .accessibilityLabel("Settings")
            }
            .font(.system(size: 12, weight: .medium))
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)
            .padding(14)
        }
        .contentShape(Rectangle())
        .contextMenu {
            AppMenuItems()
        }
        .environment(\.showSettings, openSettings)
        .frame(width: 340)
    }
}

// MARK: - Sections

private struct ClassicProviderSection: View {
    let panel: PopoverModel.Panel

    var body: some View {
        ProviderSection(
            title: panel.title,
            icon: panel.asset ?? "",
            fetchedAt: panel.fetchedAt,
            isLoading: panel.isLoading
        ) {
            let windows = panel.metrics.filter(\.isUsage)
            if !windows.isEmpty {
                HStack(spacing: 8) {
                    ForEach(windows) { metric in
                        if let window = metric.window {
                            UsageTile(label: metric.label, window: window)
                        } else {
                            UnavailableUsageTile(label: metric.label)
                        }
                    }
                }
            }

            ForEach(panel.metrics.filter { !$0.isUsage }) { metric in
                MetricTile(label: metric.label) {
                    Text(metric.text ?? "—")
                        .font(.system(.title2, design: .rounded).weight(.semibold))
                        .monospacedDigit()
                } footer: {
                    EmptyView()
                }
            }

            if let placeholder = panel.placeholder {
                PlaceholderText(placeholder)
            }

            ForEach(panel.notes, id: \.self) { note in
                WarningText(note)
            }
        }
    }
}

private struct NetworkSection: View {
    @ObservedObject var speedTest: NetworkSpeedTest

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                SectionIcon(systemName: SystemMonitor.network.symbol, title: SystemMonitor.network.title)

                // Tests run on a schedule; only call out results that have gone stale.
                if let testedAt = speedTest.result?.testedAt, Date().timeIntervalSince(testedAt) > 60 * 60 {
                    Text(testedAt.formatted(.relative(presentation: .named)))
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .help("Tested \(testedAt.formatted(date: .abbreviated, time: .shortened))")
                }
            }

            HStack(spacing: 8) {
                SpeedTile(label: "Download", value: speedTest.result.map { SpeedSample.formatBits($0.download) })
                SpeedTile(label: "Upload", value: speedTest.result.map { SpeedSample.formatBits($0.upload) })
            }

            WarningText(speedTest.message)
        }
    }
}

private struct DiskSection: View {
    let sample: SpeedSample?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionIcon(systemName: SystemMonitor.disk.symbol, title: SystemMonitor.disk.title)

            HStack(spacing: 8) {
                SpeedTile(label: "Read", value: sample.map { SpeedSample.formatBytes($0.inbound) })
                SpeedTile(label: "Write", value: sample.map { SpeedSample.formatBytes($0.outbound) })
            }
        }
    }
}

private struct SpeedTile: View {
    let label: String
    let value: String?

    var body: some View {
        MetricTile(label: label) {
            Text(value ?? "—")
                .font(.system(.title2, design: .rounded).weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(value == nil ? .secondary : .primary)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        } footer: {
            EmptyView()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(value ?? "Measuring")
    }
}

// MARK: - Building blocks

private struct ProviderSection<Content: View>: View {
    let title: String
    let icon: String
    let fetchedAt: Date?
    let isLoading: Bool
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 6) {
                SectionIcon(asset: icon, title: title)

                if let fetchedAt, Date().timeIntervalSince(fetchedAt) > 5 * 60 {
                    Text(fetchedAt.formatted(.relative(presentation: .named)))
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .help("Last updated \(fetchedAt.formatted(date: .abbreviated, time: .shortened))")
                }

                Spacer()

                if isLoading {
                    ProgressView()
                        .controlSize(.small)
                }
            }

            content
        }
        .contentShape(Rectangle())
        .contextMenu {
            AppMenuItems()
        }
    }
}

extension EnvironmentValues {
    @Entry var showSettings: () -> Void = {}
}

private struct AppMenuItems: View {
    @Environment(\.showSettings) private var openSettings

    var body: some View {
        Button("Settings…", action: openSettings)
        Button("Quit ousage") {
            NSApplication.shared.terminate(nil)
        }
    }
}

/// A provider logo or SF Symbol at the head of a section.
struct SectionIcon: View {
    var asset: String? = nil
    var systemName: String? = nil
    let title: String

    var body: some View {
        Group {
            if let asset {
                Image(asset)
                    .resizable()
                    .scaledToFit()
            } else if let systemName {
                Image(systemName: systemName)
                    .font(.system(size: 13, weight: .medium))
            }
        }
        .frame(width: 16, height: 16)
        .foregroundStyle(.primary)
        .help(title)
        .accessibilityLabel(title)
    }
}

struct MetricTile<Value: View, Footer: View>: View {
    let label: String
    @ViewBuilder let value: Value
    @ViewBuilder let footer: Footer

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label.uppercased())
                .font(.caption2.weight(.semibold))
                .tracking(0.5)
                .foregroundStyle(.secondary)

            value

            footer
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .fill(Color.primary.opacity(0.06))
        )
    }
}

private struct UsageTile: View {
    let label: String
    let window: UsageWindow

    var body: some View {
        MetricTile(label: label) {
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                Text(window.formattedPercent)
                    .font(.system(.title2, design: .rounded).weight(.semibold))
                    .foregroundStyle(Color(window.pace))

                Spacer(minLength: 4)

                if let pace = window.formattedPaceAllowance {
                    Text(pace)
                        .font(.system(.callout, design: .rounded).weight(.medium))
                        .foregroundStyle(.secondary)
                }
            }
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.7)
        } footer: {
            VStack(alignment: .leading, spacing: 5) {
                UsageBar(window: window)

                Text(window.shortReset ?? "—")
                    .font(.caption2)
                    .monospacedDigit()
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)
            }
        }
        .help(helpText)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label) usage")
        .accessibilityValue(helpText)
    }

    private var helpText: String {
        let pace = window.formattedPaceAllowance.map { ", \($0) at an even pace" } ?? ""
        return "\(window.formattedPercent) used\(pace), \(window.resetDescription ?? "reset unknown")"
    }
}

private struct UnavailableUsageTile: View {
    let label: String

    var body: some View {
        MetricTile(label: label) {
            Text("–%")
                .font(.system(.title2, design: .rounded).weight(.semibold))
                .foregroundStyle(.secondary)
        } footer: {
            VStack(alignment: .leading, spacing: 5) {
                Capsule()
                    .fill(Color.primary.opacity(0.1))
                    .frame(height: 4)

                Text("—")
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label) usage")
        .accessibilityValue("Unavailable")
    }
}

/// Usage fill with a tick marking where an even pace would be right now.
private struct UsageBar: View {
    let window: UsageWindow

    var body: some View {
        GeometryReader { proxy in
            let width = proxy.size.width

            ZStack(alignment: .leading) {
                Capsule()
                    .fill(Color.primary.opacity(0.1))

                Capsule()
                    .fill(Color(window.pace))
                    .frame(width: max(window.clampedPercent > 0 ? 4 : 0, width * window.clampedPercent / 100))

                if let pace = window.paceAllowancePercent {
                    Rectangle()
                        .fill(Color.primary.opacity(0.55))
                        .frame(width: 1.5, height: 8)
                        .offset(x: min(width - 1.5, width * pace / 100))
                }
            }
        }
        .frame(height: 4)
    }
}

struct PlaceholderText: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.caption)
            .foregroundStyle(.tertiary)
    }
}

struct WarningText: View {
    let message: String?

    init(_ message: String?) {
        self.message = message
    }

    var body: some View {
        if let message {
            Text(message)
                .font(.caption)
                .foregroundStyle(.orange)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private extension UsageWindow {
    /// Compact time until reset, e.g. "4h 38m" or "2d 10h".
    var shortReset: String? {
        guard let resetsAt else { return nil }

        let remainingMinutes = max(0, Int(ceil(resetsAt.timeIntervalSinceNow / 60)))
        let days = remainingMinutes / (24 * 60)
        let hours = (remainingMinutes % (24 * 60)) / 60
        let minutes = remainingMinutes % 60

        if days > 0 { return "\(days)d \(hours)h" }
        if hours > 0 { return "\(hours)h \(minutes)m" }
        return "\(minutes)m"
    }
}

private extension Color {
    init(_ pace: UsagePace) {
        switch pace {
        case .onPace:
            self = .green
        case .nearPace:
            self = .yellow
        case .aheadOfPace:
            self = .red
        case .neutral:
            self = .secondary
        }
    }
}

//
//  AppDelegate.swift
//  ousage
//

import AppKit
import Carbon.HIToolbox
import Combine
import ServiceManagement
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    /// All provider usage comes from the usage server on forge.
    private let usage = UsageServerStore()
    private let diskMonitor = DiskSpeedMonitor()
    private let speedTest = NetworkSpeedTest()
    private let settings = AppSettings()
    private let popover = NSPopover()
    private var settingsWindow: NSWindow?
    private var statusItem: NSStatusItem?
    private var cancellables = Set<AnyCancellable>()
    private var outsideClickMonitor: Any?
    private var toggleHotKey: GlobalHotKey?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApplication.shared.setActivationPolicy(.accessory)
        #if DEBUG
        // Design previews: `-ousageRenderDesigns /output/dir` writes PNGs of each popup layout and quits.
        if let directory = UserDefaults.standard.string(forKey: DesignPreviewRenderer.launchKey) {
            DesignPreviewRenderer.renderAll(to: URL(fileURLWithPath: directory))
            NSApplication.shared.terminate(nil)
            return
        }
        #endif
        configurePopover()
        configureStatusItem()
        registerHotKey()
        observeUsage()
        registerLaunchAtLogin()
        usage.start()
        applySettings()
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "ousageSettings") { showSettings() }
        #endif
    }

    /// Samples speeds only while something shows them.
    private func applySettings() {
        speedTest.setInterval(
            settings.enabledMonitors.contains(.network) ? settings.speedTestInterval.seconds : nil
        )
        updateDiskSampling()
        updateStatusTitle()
    }

    /// Disk speed is sampled only while the menu bar or open popup shows it.
    private func updateDiskSampling() {
        let inMenuBar = visibleMenuBarItems.contains { $0.source == .system(.disk) }
        diskMonitor.setActive(disk: inMenuBar || (popover.isShown && settings.enabledMonitors.contains(.disk)))
    }

    private func configurePopover() {
        popover.behavior = .transient
        popover.animates = true
        popover.delegate = self
        popover.contentViewController = NSHostingController(
            rootView: ContentView(
                settings: settings,
                usage: usage,
                diskMonitor: diskMonitor,
                speedTest: speedTest,
                openSettings: { [weak self] in self?.showSettings() }
            )
        )
    }

    private func configureStatusItem() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        guard let button = item.button else { return }

        button.target = self
        button.action = #selector(togglePopover)
        button.sendAction(on: [.leftMouseUp])
        button.imagePosition = .imageOnly
        button.toolTip = "ousage"
        button.setAccessibilityLabel("ousage")
        statusItem = item
        updateStatusTitle()
    }

    /// Hyper+U (⌃⌥⇧⌘U) toggles the popover from anywhere.
    private func registerHotKey() {
        toggleHotKey = GlobalHotKey(
            keyCode: kVK_ANSI_U,
            modifiers: controlKey | optionKey | shiftKey | cmdKey
        ) { [weak self] in
            self?.togglePopover()
        }
        if toggleHotKey == nil {
            NSLog("Could not register the ousage keyboard shortcut")
        }
    }

    private func observeUsage() {
        Publishers.MergeMany(
            usage.$snapshot.map { _ in () }.eraseToAnyPublisher(),
            diskMonitor.objectWillChange.eraseToAnyPublisher(),
            speedTest.$result.map { _ in () }.eraseToAnyPublisher()
        )
        .receive(on: RunLoop.main)
        .sink { [weak self] _ in
            self?.updateStatusTitle()
        }
        .store(in: &cancellables)

        settings.objectWillChange
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.applySettings()
            }
            .store(in: &cancellables)

        // Pace allowances move with time, so re-evaluate the title even without new data.
        Timer.publish(every: 60, on: .main, in: .common)
            .autoconnect()
            .sink { [weak self] _ in
                self?.updateStatusTitle()
            }
            .store(in: &cancellables)

        // Switching to another app (e.g. ⌘-Tab) doesn't involve a click, so close on deactivation too.
        NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)
            .sink { [weak self] _ in
                self?.popover.performClose(nil)
            }
            .store(in: &cancellables)
    }

    private func registerLaunchAtLogin() {
        let key = "didRegisterLoginItem"
        guard !UserDefaults.standard.bool(forKey: key) else { return }
        UserDefaults.standard.set(true, forKey: key)

        let service = SMAppService.mainApp
        guard service.status == .notRegistered else { return }

        do {
            try service.register()
        } catch {
            NSLog("Could not register ousage to launch at login: %@", error.localizedDescription)
        }
    }

    private var visibleMenuBarItems: [MenuBarItem] {
        settings.visibleMenuBarItems(providers: usage.availableProviders)
    }

    private func updateStatusTitle() {
        guard let button = statusItem?.button else { return }

        let segments = visibleMenuBarItems.map(segment(for:))
        if let image = MenuBarRenderer.image(for: segments, showsIcons: settings.showsMenuBarIcons) {
            button.image = image
        } else {
            button.image = NSImage(systemSymbolName: "gauge.with.dots.needle.33percent", accessibilityDescription: "ousage")
        }
        button.setAccessibilityValue(segments.map { "\($0.label ?? "") \($0.value)" }.joined(separator: ", "))
    }

    private func segment(for item: MenuBarItem) -> MenuBarSegment {
        switch item {
        case .claudeFiveHour, .claudeWeekly, .claudeFable,
             .codexFiveHour, .codexWeekly, .codexMonthly,
             .antigravityWeekly,
             .openCodeFiveHour, .openCodeWeekly, .openCodeMonthly:
            usageSegment(item, window(for: item))
        case .openRouterBalance:
            balanceSegment(item, usage.usage(for: .openRouter)?.balance)
        case .networkDownload: networkSpeed(item, speedTest.result?.download)
        case .networkUpload: networkSpeed(item, speedTest.result?.upload)
        case .diskRead: diskSpeed(item, diskMonitor.disk?.inbound)
        case .diskWrite: diskSpeed(item, diskMonitor.disk?.outbound)
        }
    }

    private func window(for item: MenuBarItem) -> UsageWindow? {
        guard case .provider(let provider) = item.source, let windowID = item.windowID else { return nil }
        return usage.usage(for: provider)?.window(windowID)
    }

    private func balanceSegment(_ item: MenuBarItem, _ balance: ProviderBalance?) -> MenuBarSegment {
        MenuBarSegment(
            source: item.source,
            label: settings.label(for: item),
            value: balance?.formatted ?? "$—",
            color: balance == nil ? .secondaryLabelColor : .labelColor
        )
    }

    /// Turns yellow or red while the window is running ahead of an even pace.
    private func usageSegment(_ item: MenuBarItem, _ window: UsageWindow?) -> MenuBarSegment {
        guard let window else {
            return MenuBarSegment(source: item.source, label: settings.label(for: item), value: "—", color: .secondaryLabelColor)
        }
        let paceColor = settings.colorsMenuBarByPace ? Self.overPaceColor(window.pace) : nil
        return MenuBarSegment(
            source: item.source,
            label: settings.label(for: item),
            value: window.formattedPercent,
            color: paceColor ?? .labelColor
        )
    }

    private func networkSpeed(_ item: MenuBarItem, _ bitsPerSecond: Double?) -> MenuBarSegment {
        MenuBarSegment(
            source: item.source,
            label: settings.label(for: item),
            value: bitsPerSecond.map(SpeedSample.formatBits) ?? "—",
            color: bitsPerSecond == nil ? .secondaryLabelColor : .labelColor
        )
    }

    /// Reserves the widest value's width since disk speed changes every second.
    private func diskSpeed(_ item: MenuBarItem, _ bytesPerSecond: Double?) -> MenuBarSegment {
        MenuBarSegment(
            source: item.source,
            label: settings.label(for: item),
            value: bytesPerSecond.map(SpeedSample.formatBytes) ?? "—",
            color: bytesPerSecond == nil ? .secondaryLabelColor : .labelColor,
            widthTemplate: "\(settings.label(for: item) ?? "") 888 MB/s"
        )
    }

    private static func overPaceColor(_ pace: UsagePace) -> NSColor? {
        switch pace {
        case .nearPace:
            return .systemYellow
        case .aheadOfPace:
            return .systemRed
        case .onPace, .neutral:
            return nil
        }
    }

    private func showSettings() {
        popover.performClose(nil)

        if settingsWindow == nil {
            let window = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 640, height: 600),
                styleMask: [.titled, .closable, .fullSizeContentView],
                backing: .buffered,
                defer: false
            )
            window.titlebarAppearsTransparent = true
            window.titleVisibility = .hidden
            // An empty unified toolbar gives the larger corner radius and drops the traffic lights onto the title row.
            window.toolbar = NSToolbar()
            window.toolbarStyle = .unified
            window.isReleasedWhenClosed = false
            let host = NSHostingController(
                rootView: SettingsView(
                    settings: settings,
                    usage: usage,
                    speedTest: speedTest
                )
            )
            host.sizingOptions = []
            window.contentViewController = host
            // Frame, not content size: with a toolbar the content size gets the toolbar height added on top.
            window.setFrame(NSRect(x: 0, y: 0, width: 640, height: 600), display: false)
            window.center()
            settingsWindow = window
        }

        NSApp.activate(ignoringOtherApps: true)
        settingsWindow?.makeKeyAndOrderFront(nil)
    }

    @objc
    private func togglePopover() {
        guard let button = statusItem?.button else { return }

        if popover.isShown {
            popover.performClose(nil)
        } else {
            usage.refreshIfStale()
            NSApp.activate(ignoringOtherApps: true)
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            startOutsideClickMonitor()
            updateDiskSampling()
        }
    }

    /// Clicks in other apps aren't delivered to us, so `.transient` alone can miss them.
    private func startOutsideClickMonitor() {
        guard outsideClickMonitor == nil else { return }
        outsideClickMonitor = NSEvent.addGlobalMonitorForEvents(
            matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.popover.performClose(nil)
            }
        }
    }

    private func stopOutsideClickMonitor() {
        if let outsideClickMonitor {
            NSEvent.removeMonitor(outsideClickMonitor)
        }
        outsideClickMonitor = nil
    }
}

extension AppDelegate: NSPopoverDelegate {
    func popoverDidClose(_ notification: Notification) {
        stopOutsideClickMonitor()
        updateDiskSampling()
    }
}

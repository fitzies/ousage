//
//  UsageWindow.swift
//  ousage
//

import Foundation

nonisolated enum UsagePace: Sendable {
    case onPace
    case nearPace
    case aheadOfPace
    case neutral
}

/// One usage limit, such as Claude's 5-hour window.
nonisolated struct UsageWindow: Sendable {
    let usedPercent: Double
    /// 0 when the window has no fixed length (for example a billing month).
    let windowMinutes: Double
    let resetsAt: Date?

    var clampedPercent: Double {
        min(100, max(0, usedPercent))
    }

    var formattedPercent: String {
        "\(Int(clampedPercent.rounded()))%"
    }

    var paceAllowancePercent: Double? {
        guard let resetsAt, windowMinutes > 0 else { return nil }

        let windowSeconds = windowMinutes * 60
        let remainingSeconds = max(0, resetsAt.timeIntervalSinceNow)
        let elapsedSeconds = max(0, min(windowSeconds, windowSeconds - remainingSeconds))
        return elapsedSeconds / windowSeconds * 100
    }

    var formattedPaceAllowance: String? {
        paceAllowancePercent.map { "\(Int($0.rounded()))%" }
    }

    var pace: UsagePace {
        guard let expectedPercent = paceAllowancePercent else {
            if clampedPercent >= 90 { return .aheadOfPace }
            if clampedPercent >= 80 { return .nearPace }
            return .neutral
        }

        let grace = windowMinutes <= 302 ? 5.0 : 3.0
        let allowedPercent = expectedPercent + grace

        if clampedPercent <= allowedPercent { return .onPace }
        if clampedPercent <= allowedPercent + 10 { return .nearPace }
        return .aheadOfPace
    }

    var resetDescription: String? {
        guard let resetsAt else { return nil }

        let remainingMinutes = max(0, Int(ceil(resetsAt.timeIntervalSinceNow / 60)))
        let days = remainingMinutes / (24 * 60)
        let hours = (remainingMinutes % (24 * 60)) / 60
        let minutes = remainingMinutes % 60
        let relative: String

        if days > 0 {
            relative = "\(days)d \(hours)h"
        } else if hours > 0 {
            relative = "\(hours)h \(minutes)m"
        } else {
            relative = "\(minutes)m"
        }

        return "resets \(resetsAt.formatted(.dateTime.weekday(.abbreviated).hour().minute())) · \(relative)"
    }

    /// A window whose reset time has passed has rolled over to 0%. Fixed-cadence windows move on to their
    /// next reset; the 5-hour one only starts again on next use, so its next reset isn't known.
    func rolledOver(now: Date = Date()) -> UsageWindow {
        guard let resetsAt, resetsAt <= now else { return self }

        var nextReset: Date? = nil
        if windowMinutes > 302 {
            let period = windowMinutes * 60
            let periodsElapsed = floor(now.timeIntervalSince(resetsAt) / period) + 1
            nextReset = resetsAt.addingTimeInterval(periodsElapsed * period)
        }
        return UsageWindow(usedPercent: 0, windowMinutes: windowMinutes, resetsAt: nextReset)
    }
}

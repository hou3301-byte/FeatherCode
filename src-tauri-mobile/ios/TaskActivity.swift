import ActivityKit
import Foundation
import UIKit

// Only numeric status fields cross the bridge. No message, file, path or connection data.
@_cdecl("fc_update_activity")
public func updateActivity(_ status: Int32, _ agent: Int32, _ count: Int32, _ started: Int64) {
    if #available(iOS 16.2, *), let phase = TaskAttributes.Phase(rawValue: status) {
        Task { @MainActor in
            let state = TaskAttributes.ContentState(
                phase: phase,
                agent: agent == 1 ? "AGY" : agent == 0 ? "Codex" : "FeatherCode",
                count: Int(count),
                started: Date(timeIntervalSince1970: Double(started) / 1000),
                updated: .now
            )
            ActivityController.enqueue(state)
        }
    }
}

@available(iOS 16.2, *)
@MainActor
private enum ActivityController {
    typealias LiveTask = Activity<TaskAttributes>
    static var pending: Task<Void, Never>?

    static func enqueue(_ state: TaskAttributes.ContentState) {
        let previous = pending
        pending = Task {
            await previous?.value
            await apply(state)
        }
    }

    private static func apply(_ state: TaskAttributes.ContentState) async {
        let active = LiveTask.activities
        let ending = [.clear, .completed, .failed, .interrupted].contains(state.phase)
        let content = ActivityContent(state: state, staleDate: ending ? nil : Date.now.addingTimeInterval(120))
        if ending {
            report("live:")
            for item in active {
                let policy: ActivityUIDismissalPolicy = state.phase == .clear ? .immediate : .after(.now.addingTimeInterval(45))
                await item.end(content, dismissalPolicy: policy)
            }
        } else if let current = active.first {
            await current.update(content)
        } else if state.phase != .disconnected,
                  ActivityAuthorizationInfo().areActivitiesEnabled,
                  UIApplication.shared.applicationState == .active {
            do {
                if activityPushEnabled,
                   let task = try? LiveTask.request(attributes: TaskAttributes(), content: content, pushType: .token) {
                    Task {
                        for await token in task.pushTokenUpdates {
                            guard activityPushEnabled, task.activityState == .active else { break }
                            report("live:" + token.map { String(format: "%02x", $0) }.joined())
                        }
                    }
                } else {
                    _ = try LiveTask.request(attributes: TaskAttributes(), content: content, pushType: nil)
                }
            } catch {
                // The system may limit activities or the user may disable them.
                return
            }
        }
    }
}

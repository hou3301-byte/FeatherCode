import ActivityKit
import Foundation
import UIKit

private struct BridgeActivityPayload: Decodable {
    let phase: Int32
    let agent: String?
    let count: Int?
    let started: Int64?
    let ended: Int64?
    let project: String?
    let envLabel: String?
    let title: String?
    let detail: String?
    let activityKind: String?
    let stepDone: Int?
    let stepTotal: Int?
    let filesChanged: Int?
    let approvalCount: Int?
    let privateMode: Bool?
}

// Local-only structured task snapshot crosses the in-process bridge; remote APNs remains minimal.
@_cdecl("fc_update_activity")
public func updateActivity(_ payloadPtr: UnsafePointer<CChar>?) {
    guard #available(iOS 16.2, *), let payloadPtr else { return }
    let jsonText = String(cString: payloadPtr)
    guard let data = jsonText.data(using: .utf8),
          let decoded = try? JSONDecoder().decode(BridgeActivityPayload.self, from: data),
          let phase = TaskAttributes.Phase(rawValue: decoded.phase) else {
        return
    }

    let startedDate: Date = {
        if let ms = decoded.started, ms > 0 {
            return Date(timeIntervalSince1970: Double(ms) / 1000.0)
        }
        return .now
    }()
    let endedDate: Date? = {
        if let ms = decoded.ended, ms > 0 {
            return Date(timeIntervalSince1970: Double(ms) / 1000.0)
        }
        return nil
    }()

    let state = TaskAttributes.ContentState(
        phase: phase,
        agent: decoded.agent?.isEmpty == false ? decoded.agent! : "FeatherCode",
        count: max(0, decoded.count ?? 0),
        started: startedDate,
        updated: .now,
        ended: endedDate,
        project: decoded.project ?? "",
        envLabel: decoded.envLabel ?? "",
        title: decoded.title ?? "",
        detail: decoded.detail ?? "",
        activityKind: decoded.activityKind ?? "idle",
        stepDone: max(0, decoded.stepDone ?? 0),
        stepTotal: max(0, decoded.stepTotal ?? 0),
        filesChanged: max(0, decoded.filesChanged ?? 0),
        approvalCount: max(0, decoded.approvalCount ?? 0),
        privateMode: decoded.privateMode ?? false
    )

    Task { @MainActor in
        ActivityController.enqueue(state)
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
        let content = ActivityContent(
            state: state,
            staleDate: ending ? nil : Date.now.addingTimeInterval(180)
        )

        if ending {
            report("live:")
            for item in active {
                let policy: ActivityUIDismissalPolicy =
                    state.phase == .clear ? .immediate : .after(.now.addingTimeInterval(180))
                await item.end(content, dismissalPolicy: policy)
            }
        } else if let current = active.first {
            await current.update(content)
        } else if state.phase != .disconnected,
                  ActivityAuthorizationInfo().areActivitiesEnabled,
                  UIApplication.shared.applicationState == .active {
            do {
                if activityPushEnabled,
                   let task = try? LiveTask.request(
                    attributes: TaskAttributes(),
                    content: content,
                    pushType: .token
                   ) {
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

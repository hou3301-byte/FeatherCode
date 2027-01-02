import ActivityKit
import Foundation

@available(iOS 16.2, *)
struct TaskAttributes: ActivityAttributes {
    enum Phase: Int32, Codable, Hashable {
        case clear = 0, running, approval, completed, failed, interrupted, disconnected
    }

    struct ContentState: Codable, Hashable {
        let phase: Phase
        let agent: String
        let count: Int
        let started: Date
        let updated: Date
        let ended: Date?
        let project: String
        let envLabel: String
        let title: String
        let detail: String
        let activityKind: String
        let stepDone: Int
        let stepTotal: Int
        let filesChanged: Int
        let approvalCount: Int
        let privateMode: Bool

        init(
            phase: Phase,
            agent: String,
            count: Int,
            started: Date,
            updated: Date,
            ended: Date? = nil,
            project: String = "",
            envLabel: String = "",
            title: String = "",
            detail: String = "",
            activityKind: String = "idle",
            stepDone: Int = 0,
            stepTotal: Int = 0,
            filesChanged: Int = 0,
            approvalCount: Int = 0,
            privateMode: Bool = false
        ) {
            self.phase = phase
            self.agent = agent
            self.count = count
            self.started = started
            self.updated = updated
            self.ended = ended
            self.project = project
            self.envLabel = envLabel
            self.title = title
            self.detail = detail
            self.activityKind = activityKind
            self.stepDone = stepDone
            self.stepTotal = stepTotal
            self.filesChanged = filesChanged
            self.approvalCount = approvalCount
            self.privateMode = privateMode
        }

        private enum CodingKeys: String, CodingKey {
            case phase, agent, count, started, updated, ended
            case project, envLabel, title, detail, activityKind
            case stepDone, stepTotal, filesChanged, approvalCount, privateMode
        }

        // 兼容最小字段 APNs 推送（仅包含 phase/agent/count/started/updated）
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            phase = try c.decodeIfPresent(Phase.self, forKey: .phase) ?? .running
            agent = try c.decodeIfPresent(String.self, forKey: .agent) ?? "FeatherCode"
            count = try c.decodeIfPresent(Int.self, forKey: .count) ?? 1
            started = try c.decodeIfPresent(Date.self, forKey: .started) ?? .now
            updated = try c.decodeIfPresent(Date.self, forKey: .updated) ?? .now
            ended = try c.decodeIfPresent(Date.self, forKey: .ended)
            project = try c.decodeIfPresent(String.self, forKey: .project) ?? ""
            envLabel = try c.decodeIfPresent(String.self, forKey: .envLabel) ?? ""
            title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
            detail = try c.decodeIfPresent(String.self, forKey: .detail) ?? ""
            activityKind = try c.decodeIfPresent(String.self, forKey: .activityKind) ?? "idle"
            stepDone = try c.decodeIfPresent(Int.self, forKey: .stepDone) ?? 0
            stepTotal = try c.decodeIfPresent(Int.self, forKey: .stepTotal) ?? 0
            filesChanged = try c.decodeIfPresent(Int.self, forKey: .filesChanged) ?? 0
            approvalCount = try c.decodeIfPresent(Int.self, forKey: .approvalCount) ?? 0
            privateMode = try c.decodeIfPresent(Bool.self, forKey: .privateMode) ?? false
        }
    }
}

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
    }
}

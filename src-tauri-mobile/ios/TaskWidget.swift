import ActivityKit
import SwiftUI
import WidgetKit

private struct Display {
    let state: TaskAttributes.ContentState
    let stale: Bool

    var paused: Bool { stale || state.phase == .disconnected }
    var title: String { state.count > 1 ? "\(state.count) 个任务" : state.agent }
    var label: String {
        if paused { return "等待同步" }
        switch state.phase {
        case .approval: return "等待确认"
        case .completed: return "执行完成"
        case .failed: return "执行失败"
        case .interrupted: return "已停止"
        case .running: return "正在执行"
        default: return "已结束"
        }
    }
    var symbol: String {
        if paused { return "arrow.triangle.2.circlepath" }
        switch state.phase {
        case .approval: return "hand.raised.fill"
        case .completed: return "checkmark.circle.fill"
        case .failed: return "exclamationmark.circle.fill"
        case .interrupted: return "stop.circle.fill"
        default: return state.agent == "AGY" ? "sparkles" : "terminal.fill"
        }
    }
    var tint: Color {
        if paused { return .gray }
        switch state.phase {
        case .approval: return .orange
        case .completed: return .green
        case .failed: return .red
        default: return Color(red: 0.27, green: 0.72, blue: 0.84)
        }
    }
    var icon: some View {
        Image(systemName: symbol).foregroundStyle(tint).accessibilityLabel(label)
    }
    @ViewBuilder var timer: some View {
        if !paused && state.phase == .running {
            Text(state.started, style: .timer).monospacedDigit().lineLimit(1).minimumScaleFactor(0.72)
        } else {
            Text(label).font(.caption.bold()).foregroundStyle(tint).lineLimit(1)
        }
    }
    var detail: String {
        if paused { return "打开 FeatherCode 刷新进度" }
        return state.phase == .approval ? "打开 FeatherCode 处理请求" : label
    }
}

@main
struct FeatherCodeActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TaskAttributes.self) { context in
            let info = Display(state: context.state, stale: context.isStale)
            HStack(spacing: 14) {
                info.icon.font(.title2).frame(width: 42, height: 42)
                    .background(info.tint.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
                VStack(alignment: .leading, spacing: 4) {
                    Text(info.title).font(.headline)
                    Text(info.detail).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer(minLength: 2)
                if !info.paused && context.state.phase == .running {
                    info.timer.font(.headline).frame(width: 80, alignment: .trailing)
                }
            }
            .padding(18)
            .activitySystemActionForegroundColor(info.tint)
        } dynamicIsland: { context in
            let info = Display(state: context.state, stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack { info.icon; Text(info.title).font(.headline) }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    info.timer.frame(width: 78, alignment: .trailing)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack {
                        Text(info.detail).font(.subheadline)
                        Spacer()
                        Image(systemName: "arrow.up.right")
                    }
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                info.icon
            } compactTrailing: {
                info.timer.font(.caption).frame(width: 52)
            } minimal: {
                info.icon
            }
            .keylineTint(info.tint)
        }
    }
}

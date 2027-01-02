import ActivityKit
import SwiftUI
import WidgetKit

@available(iOS 16.2, *)
private struct TaskDisplay {
    let state: TaskAttributes.ContentState
    let stale: Bool

    // FeatherCode 品牌色板（暖炭底 + 双引擎强调色）
    static let cardBackground = Color(red: 0.114, green: 0.110, blue: 0.102)
    static let agyAccent = Color(red: 0.878, green: 0.510, blue: 0.384)
    static let codexAccent = Color(red: 0.271, green: 0.722, blue: 0.839)
    static let approvalAccent = Color(red: 0.961, green: 0.620, blue: 0.043)
    static let successAccent = Color(red: 0.204, green: 0.827, blue: 0.600)
    static let dangerAccent = Color(red: 0.973, green: 0.443, blue: 0.443)
    static let mutedAccent = Color(red: 0.631, green: 0.604, blue: 0.569)

    var isPaused: Bool {
        stale || state.phase == .disconnected
    }

    var isRunning: Bool {
        !isPaused && state.phase == .running
    }

    var isApproval: Bool {
        !isPaused && state.phase == .approval
    }

    var isEnding: Bool {
        state.phase == .completed || state.phase == .failed || state.phase == .interrupted
    }

    var hasSteps: Bool {
        state.stepTotal > 0
    }

    var progressRatio: Double {
        guard state.stepTotal > 0 else { return 0 }
        let clamped = min(max(state.stepDone, 0), state.stepTotal)
        return Double(clamped) / Double(state.stepTotal)
    }

    var stepLabel: String {
        guard state.stepTotal > 0 else { return "" }
        return "\(min(state.stepDone, state.stepTotal))/\(state.stepTotal)"
    }

    var agentAccent: Color {
        switch state.agent {
        case "AGY": return Self.agyAccent
        case "Codex": return Self.codexAccent
        default: return Self.codexAccent
        }
    }

    var tint: Color {
        if isPaused { return Self.mutedAccent }
        switch state.phase {
        case .approval: return Self.approvalAccent
        case .completed: return Self.successAccent
        case .failed: return Self.dangerAccent
        case .interrupted: return Self.mutedAccent
        default: return agentAccent
        }
    }

    var statusLabel: String {
        if isPaused { return "等待同步" }
        switch state.phase {
        case .approval: return "等待确认"
        case .completed: return "已完成"
        case .failed: return "执行失败"
        case .interrupted: return "已停止"
        case .running: return "执行中"
        default: return "已结束"
        }
    }

    var badgeSymbol: String {
        if isPaused { return "arrow.triangle.2.circlepath" }
        switch state.phase {
        case .approval: return "hand.raised.fill"
        case .completed: return "checkmark.circle.fill"
        case .failed: return "exclamationmark.triangle.fill"
        case .interrupted: return "stop.circle.fill"
        default: return state.agent == "AGY" ? "sparkles" : "terminal.fill"
        }
    }

    var activitySymbol: String {
        if isPaused { return "wifi.slash" }
        if isApproval { return "hand.raised.fill" }
        switch state.activityKind {
        case "command": return "terminal"
        case "file": return "doc.badge.gearshape"
        case "search": return "magnifyingglass"
        case "mcp": return "wrench.and.screwdriver"
        case "thinking": return "brain.head.profile"
        case "responding": return "text.bubble"
        case "done": return "checkmark.circle.fill"
        case "error": return "exclamationmark.circle.fill"
        default: return state.agent == "AGY" ? "sparkles" : "bolt.fill"
        }
    }

    var headerPrimary: String {
        if !state.privateMode && !state.project.isEmpty {
            return state.project
        }
        return state.agent
    }

    var headerEnvTag: String {
        if state.privateMode { return "" }
        if !state.envLabel.isEmpty { return state.envLabel }
        return ""
    }

    var headline: String {
        if !state.privateMode && !state.title.isEmpty {
            return state.title
        }
        if isApproval {
            return state.approvalCount > 1
                ? "\(state.approvalCount) 项操作请求等待确认"
                : "\(state.agent) 等待你的确认"
        }
        if state.count > 1 {
            return "\(state.count) 个任务并行执行中"
        }
        switch state.phase {
        case .completed: return "\(state.agent) 任务已完成"
        case .failed: return "\(state.agent) 任务执行失败"
        case .interrupted: return "\(state.agent) 任务已停止"
        default: return "\(state.agent) 任务正在执行"
        }
    }

    var subtitle: String {
        if isPaused {
            return !state.privateMode && !state.detail.isEmpty
                ? "上次状态：\(state.detail)"
                : "轻点打开 FeatherCode 恢复实时同步"
        }
        if !state.privateMode && !state.detail.isEmpty {
            return state.detail
        }
        switch state.phase {
        case .approval: return "轻点打开 FeatherCode 处理权限或提问"
        case .completed:
            return state.filesChanged > 0
                ? "已修改 \(state.filesChanged) 个文件 · 轻点查看结果"
                : "轻点打开 FeatherCode 查看完整回复"
        case .failed: return "执行遇到异常 · 轻点查看详情"
        case .interrupted: return "任务已手动停止"
        default: return hasSteps ? "正在按计划推进（步骤 \(stepLabel)）" : "后台实时同步中…"
        }
    }

    var formattedDuration: String? {
        guard isEnding else { return nil }
        let end = state.ended ?? state.updated
        let sec = max(1, Int(end.timeIntervalSince(state.started)))
        let h = sec / 3600
        let m = (sec % 3600) / 60
        let s = sec % 60
        if h > 0 {
            return String(format: "%d:%02d:%02d", h, m, s)
        }
        return String(format: "%02d:%02d", m, s)
    }

    var extraRunningCount: Int {
        max(0, state.count - 1)
    }
}

@available(iOS 16.2, *)
private struct SegmentedProgressBar: View {
    let done: Int
    let total: Int
    let tint: Color
    let active: Bool

    var body: some View {
        let clampedDone = min(max(done, 0), max(total, 1))
        if total <= 8 {
            HStack(spacing: 4) {
                ForEach(0..<total, id: \.self) { index in
                    let isCompleted = index < clampedDone
                    let isCurrent = active && index == clampedDone
                    Capsule()
                        .fill(
                            isCompleted
                                ? tint
                                : isCurrent
                                    ? tint.opacity(0.42)
                                    : Color.white.opacity(0.14)
                        )
                        .frame(height: 4.5)
                }
            }
        } else {
            GeometryReader { geo in
                let ratio = CGFloat(clampedDone) / CGFloat(max(total, 1))
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.white.opacity(0.14))
                    Capsule()
                        .fill(tint)
                        .frame(width: max(8, geo.size.width * ratio))
                }
            }
            .frame(height: 5)
        }
    }
}

@available(iOS 16.2, *)
private struct LockScreenTaskCard: View {
    let info: TaskDisplay

    var body: some View {
        ZStack(alignment: .top) {
            // 顶部极淡品牌光晕，区分运行/审批/完成/失败语义
            LinearGradient(
                colors: [info.tint.opacity(info.isApproval ? 0.22 : 0.14), .clear],
                startPoint: .top,
                endPoint: .bottom
            )
            .frame(height: 56)

            VStack(alignment: .leading, spacing: 9) {
                // Row 1: 引擎徽章 + 项目/环境 + 右侧状态/计时
                HStack(alignment: .center, spacing: 8) {
                    HStack(spacing: 6) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 7, style: .continuous)
                                .fill(info.tint.opacity(0.18))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                                        .strokeBorder(info.tint.opacity(0.35), lineWidth: 0.75)
                                )
                            Image(systemName: info.badgeSymbol)
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(info.tint)
                        }
                        .frame(width: 24, height: 24)

                        Text(info.state.agent)
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(info.agentAccent)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(info.agentAccent.opacity(0.16), in: Capsule())

                        if info.headerPrimary != info.state.agent {
                            Text(info.headerPrimary)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(.white.opacity(0.95))
                                .lineLimit(1)
                                .privacySensitive()
                        }

                        if !info.headerEnvTag.isEmpty {
                            Text(info.headerEnvTag)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(.white.opacity(0.55))
                                .lineLimit(1)
                        }
                    }

                    Spacer(minLength: 6)

                    rightStatusBadge
                }

                // Row 2: 任务主标题（锁屏未解锁时自动隐私保护）
                Text(info.headline)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .privacySensitive()

                // Row 3: 当前动作 / 审批详情 + 步数比
                HStack(alignment: .center, spacing: 6) {
                    Image(systemName: info.activitySymbol)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(info.isApproval ? info.tint : .white.opacity(0.68))

                    Text(info.subtitle)
                        .font(.system(size: 12.5, weight: info.isApproval ? .medium : .regular))
                        .foregroundStyle(info.isApproval ? info.tint : .white.opacity(0.76))
                        .lineLimit(1)
                        .privacySensitive()

                    Spacer(minLength: 4)

                    if info.hasSteps {
                        Text("步骤 \(info.stepLabel)")
                            .font(.system(size: 11.5, weight: .semibold))
                            .monospacedDigit()
                            .foregroundStyle(info.tint)
                    }
                }

                // Row 4: 分段进度条（有步骤时）+ 底部微统计 / 操作引导
                if info.hasSteps {
                    SegmentedProgressBar(
                        done: info.state.stepDone,
                        total: info.state.stepTotal,
                        tint: info.tint,
                        active: info.isRunning
                    )
                }

                if shouldShowFooter {
                    HStack(alignment: .center, spacing: 8) {
                        if info.isApproval {
                            HStack(spacing: 4) {
                                Text("轻点前往处理")
                                Image(systemName: "arrow.up.right")
                                    .font(.system(size: 10, weight: .bold))
                            }
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(Color.black.opacity(0.88))
                            .padding(.horizontal, 9)
                            .padding(.vertical, 3.5)
                            .background(info.tint, in: Capsule())
                        } else if info.state.filesChanged > 0 {
                            Label("已改 \(info.state.filesChanged) 文件", systemImage: "doc.text")
                                .font(.system(size: 11, weight: .medium))
                                .monospacedDigit()
                                .foregroundStyle(.white.opacity(0.62))
                        } else if info.isPaused {
                            Label("点击同步最新进度", systemImage: "arrow.clockwise")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(.white.opacity(0.58))
                        }

                        Spacer(minLength: 4)

                        if info.state.approvalCount > 1 {
                            Text("共 \(info.state.approvalCount) 项待确认")
                                .font(.system(size: 11, weight: .semibold))
                                .monospacedDigit()
                                .foregroundStyle(TaskDisplay.approvalAccent)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(TaskDisplay.approvalAccent.opacity(0.16), in: Capsule())
                        } else if info.extraRunningCount > 0 {
                            Text("+\(info.extraRunningCount) 个后台任务")
                                .font(.system(size: 11, weight: .medium))
                                .monospacedDigit()
                                .foregroundStyle(.white.opacity(0.68))
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(Color.white.opacity(0.09), in: Capsule())
                        }
                    }
                    .padding(.top, 1)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
        }
    }

    private var shouldShowFooter: Bool {
        info.isApproval
            || info.isPaused
            || info.state.filesChanged > 0
            || info.extraRunningCount > 0
            || info.state.approvalCount > 1
    }

    @ViewBuilder
    private var rightStatusBadge: some View {
        if info.isRunning {
            HStack(spacing: 5) {
                Circle()
                    .fill(info.tint)
                    .frame(width: 6, height: 6)
                Text(info.state.started, style: .timer)
                    .font(.system(size: 13.5, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(.white.opacity(0.95))
                    .multilineTextAlignment(.trailing)
                    .frame(minWidth: 42, alignment: .trailing)
            }
        } else if info.isApproval {
            HStack(spacing: 4) {
                Circle()
                    .fill(info.tint)
                    .frame(width: 5.5, height: 5.5)
                Text("待确认")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(info.tint)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(info.tint.opacity(0.18), in: Capsule())
        } else if let duration = info.formattedDuration {
            HStack(spacing: 5) {
                Text(info.statusLabel)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(info.tint)
                Text(duration)
                    .font(.system(size: 11.5, weight: .medium))
                    .monospacedDigit()
                    .foregroundStyle(.white.opacity(0.65))
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(info.tint.opacity(0.14), in: Capsule())
        } else {
            Text(info.statusLabel)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(info.tint)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(info.tint.opacity(0.16), in: Capsule())
        }
    }
}

@available(iOS 16.2, *)
@main
struct FeatherCodeActivityWidget: Widget {
    private let deepLink = URL(string: "feathercode://task")

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TaskAttributes.self) { context in
            let info = TaskDisplay(state: context.state, stale: context.isStale)
            LockScreenTaskCard(info: info)
                .widgetURL(deepLink)
                .activityBackgroundTint(TaskDisplay.cardBackground.opacity(0.92))
                .activitySystemActionForegroundColor(info.tint)
        } dynamicIsland: { context in
            let info = TaskDisplay(state: context.state, stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        Image(systemName: info.badgeSymbol)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(info.tint)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(info.headerPrimary)
                                .font(.system(size: 13.5, weight: .semibold))
                                .foregroundStyle(.white)
                                .lineLimit(1)
                                .privacySensitive()
                            if !info.headerEnvTag.isEmpty {
                                Text("\(info.state.agent) · \(info.headerEnvTag)")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(.white.opacity(0.55))
                                    .lineLimit(1)
                            }
                        }
                    }
                    .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 2) {
                        if info.isRunning {
                            Text(info.state.started, style: .timer)
                                .font(.system(size: 14, weight: .semibold))
                                .monospacedDigit()
                                .foregroundStyle(.white)
                                .multilineTextAlignment(.trailing)
                                .frame(width: 58, alignment: .trailing)
                        } else {
                            Text(info.statusLabel)
                                .font(.system(size: 12, weight: .bold))
                                .foregroundStyle(info.tint)
                        }
                        if info.hasSteps {
                            Text("步骤 \(info.stepLabel)")
                                .font(.system(size: 10.5, weight: .semibold))
                                .monospacedDigit()
                                .foregroundStyle(info.tint)
                        } else if let duration = info.formattedDuration {
                            Text(duration)
                                .font(.system(size: 10.5))
                                .monospacedDigit()
                                .foregroundStyle(.white.opacity(0.6))
                        }
                    }
                    .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 7) {
                        Text(info.headline)
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                            .privacySensitive()

                        HStack(spacing: 6) {
                            Image(systemName: info.activitySymbol)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(info.isApproval ? info.tint : .white.opacity(0.68))
                            Text(info.subtitle)
                                .font(.system(size: 12))
                                .foregroundStyle(info.isApproval ? info.tint : .white.opacity(0.75))
                                .lineLimit(1)
                                .privacySensitive()
                            Spacer(minLength: 4)
                            if info.isApproval {
                                Text("去处理 ↗")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(Color.black.opacity(0.88))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 2.5)
                                    .background(info.tint, in: Capsule())
                            } else if info.state.filesChanged > 0 {
                                Text("改 \(info.state.filesChanged) 文件")
                                    .font(.system(size: 11, weight: .medium))
                                    .monospacedDigit()
                                    .foregroundStyle(.white.opacity(0.6))
                            } else if info.extraRunningCount > 0 {
                                Text("+\(info.extraRunningCount) 任务")
                                    .font(.system(size: 11, weight: .medium))
                                    .monospacedDigit()
                                    .foregroundStyle(.white.opacity(0.6))
                            }
                        }

                        if info.hasSteps {
                            SegmentedProgressBar(
                                done: info.state.stepDone,
                                total: info.state.stepTotal,
                                tint: info.tint,
                                active: info.isRunning
                            )
                        }
                    }
                    .padding(.horizontal, 6)
                    .padding(.top, 2)
                }
            } compactLeading: {
                Image(systemName: info.badgeSymbol)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(info.tint)
                    .padding(.leading, 2)
            } compactTrailing: {
                if info.isApproval {
                    Text("确认")
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(info.tint)
                        .padding(.trailing, 2)
                } else if info.isRunning && info.hasSteps {
                    Text(info.stepLabel)
                        .font(.system(size: 12, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(info.tint)
                        .padding(.trailing, 2)
                } else if info.isRunning {
                    Text(info.state.started, style: .timer)
                        .font(.system(size: 12, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                        .frame(width: 44, alignment: .trailing)
                } else {
                    Image(systemName: info.badgeSymbol)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(info.tint)
                }
            } minimal: {
                if info.isRunning && info.hasSteps {
                    Gauge(value: info.progressRatio) {
                        Image(systemName: info.badgeSymbol)
                    }
                    .gaugeStyle(.accessoryCircularCapacity)
                    .tint(info.tint)
                } else {
                    Image(systemName: info.badgeSymbol)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(info.tint)
                }
            }
            .widgetURL(deepLink)
            .keylineTint(info.tint)
        }
    }
}

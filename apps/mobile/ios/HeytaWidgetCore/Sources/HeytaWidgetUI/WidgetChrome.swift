import AppIntents
import SwiftUI

import HeytaWidgetCore

/**
 四款组件共用的零件（Swift 侧）。
 ==================================

 与 Android 的 `WidgetViewParts.kt` 一一对应 —— 那边是因为 `RemoteViews` 只能
 按固定 id 操作视图，这边是因为四款组件的"外壳"本来就该长得一样。

 ## 🔴 文案**不能**硬编码成中文

 这一段是刻意放在这里的：iOS 侧**没有任何自动门禁**能发现硬编码文案
（`check:ui-language` 只扫 `apps/…/src` 下的 ts/tsx，`check:layering` 的
`SKIP_DIRS` 直接跳过 `ios`）。所以这里用一个显式的 [WidgetStrings] 表，
让"加一条文案"这件事**必须**在 zh 与 en 两处各写一次 ——
它仍然可能漂移，但至少不会有人"顺手"写一个中文字面量而没人发现。

 ⚠️ 更彻底的方案是 `.xcstrings` 字符串目录 + 扩展自己的 bundle。
 那需要 Xcode target 与 `CFBundleLocalizations` 配置，属于 W2 的 target 接线部分；
 这里先用表 —— 它至少是**可测的**（见 `WidgetStringsTests`）。
 */
public enum WidgetLanguage: Sendable {
    case zh, en

    /// 从系统偏好里读。**只支持 zh / en**，其余一律回落到 en。
    public static func current(
        preferred: [String] = Locale.preferredLanguages,
        applicationLocale: String? = WidgetLocalePreference.current()
    ) -> WidgetLanguage {
        if let applicationLocale = WidgetLocalePreference.supported(applicationLocale) {
            return applicationLocale == "zh-CN" ? .zh : .en
        }
        guard let first = preferred.first?.lowercased() else { return .en }
        return first.hasPrefix("zh") ? .zh : .en
    }
}

/// 小组件用到的全部文案。zh / en 一一对应。
public struct WidgetStrings: Sendable {
    public let language: WidgetLanguage

    public init(language: WidgetLanguage) {
        self.language = language
    }

    private func pick(_ zh: String, _ en: String) -> String {
        language == .zh ? zh : en
    }

    // —— 通用 ——

    /// 没有快照 / 密钥拿不到 / 解密失败。四款组件共用。
    public var openAppToShow: String {
        pick("打开 heyta 查看内容", "Open heyta to show content")
    }

    /// 快照过期（`now >= validUntil`）。
    public var dataExpired: String { pick("内容已过期，打开 heyta 更新", "Open heyta to refresh outdated content") }

    /// 用完但确实没有内容可列。
    public var nothingToday: String { pick("今天没有任务", "Nothing today") }

    public var noHabits: String { pick("还没有习惯", "No habits yet") }

    public var notFocusing: String { pick("没有进行中的专注", "Not focusing") }

    public var focusInProgress: String { pick("专注中", "Focusing") }

    // —— 四象限 ——
    //
    // 🔴 这四个名字必须与 `packages/domain/src/quadrant.ts` 的 `QUADRANT_META.label`
    //    逐字一致。不一致的表现是"应用里叫重要且紧急、组件上叫别的名称"，
    //    而**两处都"对"**，只是不同 —— 没有任何门禁会发现。
    //    Android 侧在 `values/strings.xml` 里有同样一组。
    public var quadrant1: String { pick("重要且紧急", "Urgent & important") }
    public var quadrant2: String { pick("重要不紧急", "Important, not urgent") }
    public var quadrant3: String { pick("紧急不重要", "Urgent, not important") }
    public var quadrant4: String { pick("不重要不紧急", "Neither") }

    public func quadrant(_ slot: String) -> String {
        switch slot {
        case "1": return quadrant1
        case "2": return quadrant2
        case "3": return quadrant3
        case "4": return quadrant4
        default: return slot
        }
    }

    /// 仅当完整文案放不下时使用。辅助功能总是读取完整名称。
    public func compactQuadrant(_ slot: String) -> String {
        switch slot {
        case "1": return pick("重要且紧急", "Both")
        case "2": return pick("重要不紧急", "Important only")
        case "3": return pick("紧急不重要", "Urgent only")
        default: return quadrant(slot)
        }
    }

    // —— 计数 ——

    /// "3/5"。
    public func counter(done: Int, total: Int) -> String { "\(done)/\(total)" }

    /// "目标 25 分钟"。
    public func targetMinutes(_ minutes: Int) -> String {
        pick("目标 \(minutes) 分钟", "Target \(minutes) min")
    }

    /// "连续 12 天"。
    public func streakDays(_ days: Int) -> String {
        pick("连续 \(days) 天", "\(days)-day streak")
    }

    // —— W5-2 锁屏组件 ——
    //
    // ⚠️ 行内（`.accessoryInline`）那三条是**独立文案**，不是长文案的截断。
    //    它的位置只有十几个字符宽，"打开 Heyta 以显示内容"会被系统截成
    //    "打开 Heyta 以显…"。给一条本来就短的，比让系统随手截断好 ——
    //    截断的位置由字体与语言决定，**我们控制不了也测不到**。

    /// 锁屏矩形那块的小标题。
    public var widgetTitle: String { pick("今日任务", "Today") }

    /// 手表上的习惯标题（`widgetTitle` 是任务用的）。
    public var widgetTitleHabits: String { pick("今日习惯", "Habits") }

    /// 无障碍朗读用："还有 3 件事"。**不要**用它做可见文案（太长）。
    public func openTaskCount(_ count: Int) -> String {
        pick("还有 \(count) 个任务", "\(count) tasks left")
    }

    /// 行内 · 没数据。
    public var inlineNoData: String { pick("Heyta 待打开", "Heyta — open") }

    /// 行内 · 全部完成。
    public var inlineAllDone: String { pick("全部完成", "All done") }

    /// 行内 · "还有 3 件"。
    public func inlineOpenCount(_ count: Int) -> String {
        pick("还有 \(count) 件", "\(count) left")
    }

    // —— W5-3 专注 / 灵动岛 ——
    //
    // 🔴 这是**唯一**一个允许显示倒计时的位置：灵动岛由系统按时间轴驱动
    //    （`Text(timerInterval:)`），每秒自己算 —— 不是一个静态快照。
    //    主屏/锁屏的专注卡片仍然**只显示目标时长**。

    /// 专注结束时刻已经过去 / 暂停中。
    public var focusPaused: String { pick("已暂停", "Paused") }

    /// "本轮目标 25 分钟"。
    public var focusFinished: String { pick("专注结束", "Focus done") }

    /// 灵动岛展开时的小标题。
    public var focusRunning: String { pick("专注中", "Focusing") }
}

// ─────────────────────────────────────────────────────────────
// 零件
// ─────────────────────────────────────────────────────────────

public extension WidgetStrings {
    var widgetTitleFocus: String { pick("今日专注", "Focus") }
    var widgetTitleQuadrant: String { pick("四象限", "Priority matrix") }
    var watchTodayDescription: String { pick("查看今天的任务和进度。", "See today’s tasks and progress.") }
    var todayDescription: String { pick("查看今日进度，轻点任务即可勾选。", "See today’s progress and tap a task to check it off.") }
    var quadrantDescription: String { pick("按重要性和紧急程度查看任务。", "View tasks by importance and urgency.") }
    var habitsDescription: String { pick("查看今天的打卡进度和连续天数。", "See today’s habits and streaks.") }
    var focusDescription: String { pick("查看本轮专注的目标时长。", "See the goal for your current focus session.") }
    func compactStreak(_ days: Int) -> String { pick("\(days) 天", "\(days)d") }
    var completed: String { pick("已完成", "Completed") }
    var incomplete: String { pick("未完成", "Not completed") }

    /// 仅供系统选取器使用。示例不读取快照，也不显示容易过时的固定日期。
    var previewContent: WidgetContent {
        let brief = pick("整理会议纪要", "Meeting notes")
        let books = pick("归还图书", "Return books")
        let walk = pick("午后散步", "Afternoon walk")
        let plan = pick("准备下周计划", "Plan next week")
        return WidgetContent(
            state: .ready, dayStr: nil,
            payload: WidgetPayload(
                today: [
                    WidgetTask(id: "p1", title: brief, isDone: false),
                    WidgetTask(id: "p2", title: books, isDone: false),
                    WidgetTask(id: "p3", title: walk, isDone: true),
                ],
                quadrant: [
                    "1": [WidgetTask(id: "q1", title: brief, isDone: false)],
                    "2": [WidgetTask(id: "q2", title: plan, isDone: false)],
                    "3": [WidgetTask(id: "q3", title: books, isDone: false)],
                    "4": [WidgetTask(id: "q4", title: pick("整理相册", "Sort photos"), isDone: true)],
                ],
                habits: [
                    WidgetHabit(id: "h1", title: pick("晨跑", "Run"), doneToday: true, streak: 12),
                    WidgetHabit(id: "h2", title: pick("阅读", "Read"), doneToday: false, streak: 3),
                    WidgetHabit(id: "h3", title: pick("拉伸", "Stretch"), doneToday: false, streak: 0),
                ],
                focus: WidgetFocus(active: true, targetSeconds: 1500, sessionTitle: plan),
                projectColors: [:]
            ), targets: [:]
        )
    }
}

enum WidgetLayout {
    static let sectionGap: CGFloat = 6
    static let columnGap: CGFloat = 12
    static let rowHeight: CGFloat = 30

    /// 只截取显示行。计数和点击目标始终来自完整模型。
    static func visible<Row>(_ rows: [Row], height: CGFloat, rowHeight: CGFloat) -> ArraySlice<Row> {
        guard height > 0, rowHeight > 0 else { return rows.prefix(0) }
        let count = max(1, Int(height / rowHeight))
        return rows.prefix(min(count, TodayWidgetModel.rowSlots))
    }
}

/// 先为标题与计数保留空间。系统边距、字体或卡片尺寸变化后，剩余空间决定行数。
struct WidgetRows<Row, ID: Hashable, Content: View>: View {
    let rows: [Row]
    let id: KeyPath<Row, ID>
    @ViewBuilder let content: (Row) -> Content
    @ScaledMetric(relativeTo: .subheadline) private var rowHeight = WidgetLayout.rowHeight

    var body: some View {
        GeometryReader { bounds in
            let visible = WidgetLayout.visible(rows, height: bounds.size.height, rowHeight: rowHeight)
            let height = min(rowHeight * 1.25, bounds.size.height / CGFloat(max(1, visible.count)))
            VStack(spacing: 0) {
                ForEach(visible, id: id) { row in
                    content(row)
                        .frame(height: height)
                }
            }
        }
    }
}

public struct WidgetHeaderView: View {
    let title: String
    let compactTitle: String?
    let trailing: String?

    public init(title: String, compactTitle: String? = nil, trailing: String? = nil) {
        self.compactTitle = compactTitle
        self.title = title
        self.trailing = trailing
    }

    public var body: some View {
        HStack(spacing: WidgetLayout.sectionGap) {
            ViewThatFits(in: .horizontal) {
                Text(title)
                Text(compactTitle ?? title)
            }
            .font(.subheadline.weight(.semibold))
            .accessibilityLabel(title)
            Spacer(minLength: 0)
            if let trailing {
                Text(trailing)
                    .font(.caption.weight(.medium))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .layoutPriority(1)
            }
        }
        .lineLimit(1)
    }
}

public struct WidgetTaskRowView<Intent: AppIntent>: View {
    let row: WidgetTaskRow
    let toggle: Intent
    let strings: WidgetStrings

    public init(row: WidgetTaskRow, toggle: Intent, strings: WidgetStrings) {
        self.row = row
        self.toggle = toggle
        self.strings = strings
    }

    public var body: some View {
        Button(intent: toggle) {
            HStack(spacing: WidgetLayout.sectionGap) {
                Image(systemName: row.isDone ? "checkmark.circle.fill" : "circle")
                    .font(.body)
                    .foregroundStyle(row.isDone ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
                Text(row.title)
                    .font(.subheadline)
                    .strikethrough(row.isDone, color: .secondary)
                    .foregroundStyle(row.isDone ? Color.secondary : Color.primary)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(row.isDone ? strings.completed : strings.incomplete)
    }
}

struct WidgetReadOnlyRowView: View {
    let row: HabitsWidgetRow
    let strings: WidgetStrings

    var body: some View {
        ViewThatFits(in: .horizontal) {
            if row.streak > 0 { habit(streak: strings.streakDays(row.streak)) }
            habit(streak: nil)
        }
        .lineLimit(1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.title)
        .accessibilityValue(accessibilityStatus)
    }

    private var accessibilityStatus: String {
        let status = row.doneToday ? strings.completed : strings.incomplete
        return row.streak > 0 ? "\(status), \(strings.streakDays(row.streak))" : status
    }

    private func habit(streak: String?) -> some View {
        HStack(spacing: WidgetLayout.sectionGap) {
            Image(systemName: row.doneToday ? "checkmark" : "minus")
                .font(.caption.weight(.semibold))
                .foregroundStyle(row.doneToday ? Color.accentColor : Color.secondary)
                .accessibilityHidden(true)
            Text(row.title)
                .font(.subheadline)
                .foregroundStyle(row.doneToday ? Color.secondary : Color.primary)
            Spacer(minLength: 0)
            if row.streak > 0 {
                Text(streak ?? strings.compactStreak(row.streak))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                    .layoutPriority(1)
                    .minimumScaleFactor(0.8)
            }
        }
    }
}

struct WidgetMessageView: View {
    let text: String
    let title: String

    init(_ text: String, title: String) {
        self.text = text
        self.title = title
    }

    var body: some View {
        VStack(alignment: .leading, spacing: WidgetLayout.sectionGap) {
            WidgetHeaderView(title: title)
            Text(text)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }
}

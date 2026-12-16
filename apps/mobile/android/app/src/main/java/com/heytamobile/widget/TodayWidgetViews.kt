package com.heytamobile.widget

import android.content.Context
import android.widget.RemoteViews
import com.heytamobile.R

/**
 * 把 [TodayWidgetModel] 画成 `RemoteViews`。
 *
 * ## 这一层刻意没有任何判断
 *
 * "该显示什么"全在 [TodayWidgetModelBuilder] 与 [WidgetGate] 里（纯逻辑、有单测）。
 * 这里只做"照着抄" —— 因为 `RemoteViews` 在 JVM 单测里是**桩**（调用抛 `Stub!`），
 * 这一层**只能靠真机验证**，所以要把判断尽量挤出去。
 *
 * ⚠️ 行槽、头部、消息三段共用渲染在 [WidgetViewParts]；点击相关的常量与
 * `PendingIntent` 构造在 [WidgetClicks]（四款组件共用一处，那里装着三个不报错的
 * 安全细节：data URI、`FLAG_IMMUTABLE`、`exported="false"`）。
 * 这里只剩"今天这一栏怎么组织"。
 */
object TodayWidgetViews {

    /** 本款组件在 data URI 里的 authority。见 [WidgetClicks.toggle]。 */
    private const val AUTHORITY = "toggle"

    /** 供测试断言"模型里的行数够不够放"用。 */
    val ROW_SLOTS: Int get() = WidgetViewParts.ROW_COUNT

    fun render(context: Context, model: TodayWidgetModel, rowLimit: Int = ROW_SLOTS): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_today)

        WidgetViewParts.bindListHeader(
            context, views, R.string.widget_today_description, model.state, model.doneCount, model.totalCount,
        )

        WidgetViewParts.bindRows(context, views, model.rows.take(rowLimit), TodayWidgetProvider::class.java, AUTHORITY)

        WidgetViewParts.bindMessage(
            context,
            views,
            // ⚠️ 只有 READY 且真的 0 条才算"今天没有任务"。
            // 把"解不开密"也算成这一条，就是在**骗用户说今天没事** —— 见 `contentFor` 的注释。
            WidgetViewParts.statusMessage(model.state)
                ?: R.string.widget_message_no_tasks.takeIf { model.rows.isEmpty() },
        )

        WidgetViewParts.applyTheme(
            context,
            views,
            R.id.widget_root,
            intArrayOf(R.id.widget_header, R.id.widget_row_0, R.id.widget_row_1, R.id.widget_row_2,
                R.id.widget_row_3, R.id.widget_row_4),
            mutedTextIds = intArrayOf(R.id.widget_message, R.id.widget_progress),
        )

        return views
    }
}

package com.heytamobile.widget

import android.content.Context
import android.view.View
import android.widget.RemoteViews
import com.heytamobile.R

/**
 * 把 [QuadrantWidgetModel] 画成 `RemoteViews`。
 *
 * ⚠️ 与其它三款不同，这款的点阵是**每象限 2 个固定槽**，而不是那 5 个通用行槽 ——
 * 见 `res/layout/widget_quadrant.xml` 顶部注释。判断仍然全在
 * [QuadrantWidgetModelBuilder] 与 [WidgetGate] 里；这里只做"照着抄"。
 */
object QuadrantWidgetViews {

    /** 本款组件在 data URI 里的 authority。见 [WidgetClicks.toggle]。 */
    private const val AUTHORITY = "quadrant-toggle"

    /** 一个象限的视图 id 组合。顺序与 [QuadrantWidgetModelBuilder.SLOTS] 必须一致。 */
    private class Group(val headerId: Int, val countId: Int, val labelRes: Int, val rowIds: IntArray)

    private val GROUPS = arrayOf(
        Group(
            headerId = R.id.widget_quadrant_1_header,
            countId = R.id.widget_quadrant_1_progress,
            labelRes = R.string.widget_quadrant_1,
            rowIds = intArrayOf(R.id.widget_quadrant_1_row_0, R.id.widget_quadrant_1_row_1),
        ),
        Group(
            headerId = R.id.widget_quadrant_2_header,
            countId = R.id.widget_quadrant_2_progress,
            labelRes = R.string.widget_quadrant_2,
            rowIds = intArrayOf(R.id.widget_quadrant_2_row_0, R.id.widget_quadrant_2_row_1),
        ),
        Group(
            headerId = R.id.widget_quadrant_3_header,
            countId = R.id.widget_quadrant_3_progress,
            labelRes = R.string.widget_quadrant_3,
            rowIds = intArrayOf(R.id.widget_quadrant_3_row_0, R.id.widget_quadrant_3_row_1),
        ),
        Group(
            headerId = R.id.widget_quadrant_4_header,
            countId = R.id.widget_quadrant_4_progress,
            labelRes = R.string.widget_quadrant_4,
            rowIds = intArrayOf(R.id.widget_quadrant_4_row_0, R.id.widget_quadrant_4_row_1),
        ),
    )

    /** 每个象限的槽数。供测试断言"模型给的行数没超出槽数"用。 */
    val ROWS_PER_GROUP_SLOTS: Int get() = GROUPS[0].rowIds.size

    fun render(context: Context, model: QuadrantWidgetModel, rowLimit: Int): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_quadrant)
        views.setTextViewText(R.id.widget_header, context.getString(R.string.widget_quadrant_description))
        val hasTasks = model.state == WidgetState.READY && model.groups.any { it.total > 0 }
        // Hide the whole grid for expired, missing and empty snapshots, including 0/0 labels.
        val visibility = if (hasTasks) View.VISIBLE else View.GONE
        views.setViewVisibility(R.id.widget_band_0, visibility)
        views.setViewVisibility(R.id.widget_band_1, visibility)
        for ((index, group) in GROUPS.withIndex()) {
            val data = model.groups.getOrNull(index)?.takeIf { hasTasks && it.total > 0 }
            views.setTextViewText(group.headerId, context.getString(group.labelRes))
            views.setTextViewText(group.countId, data?.let {
                context.getString(R.string.widget_progress, it.done, it.total)
            } ?: "")
            for ((slot, rowId) in group.rowIds.withIndex()) {
                WidgetViewParts.bindRow(
                    context = context,
                    views = views,
                    viewId = rowId,
                    row = if (slot < rowLimit) data?.rows?.getOrNull(slot) else null,
                    receiver = QuadrantWidgetProvider::class.java,
                    authority = AUTHORITY,
                )
            }
        }
        WidgetViewParts.bindMessage(
            context,
            views,
            WidgetViewParts.statusMessage(model.state) ?: R.string.widget_message_no_tasks.takeUnless { hasTasks },
        )
        WidgetViewParts.applyTheme(
            context,
            views,
            R.id.widget_root,
            intArrayOf(R.id.widget_header) + GROUPS.flatMap { listOf(it.headerId) + it.rowIds.toList() }.toIntArray(),
            mutedTextIds = intArrayOf(R.id.widget_message) + GROUPS.map { it.countId }.toIntArray(),
        )
        return views
    }
}

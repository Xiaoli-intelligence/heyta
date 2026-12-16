package com.heytamobile.widget

/** All measurements are pixels after applying the launcher's density and font scale. */
internal class WidgetLayout(
    private val inset: Int,
    private val header: Int,
    private val group: Int,
    private val row: Int,
) {
    private fun body(height: Int) = (height - 2 * inset - header).coerceAtLeast(0)

    fun listRows(height: Int) = (body(height) / row).coerceAtMost(WidgetViewParts.ROW_COUNT)

    // Two equal-height bands, each with a heading and at most two interactive tasks.
    fun quadrantRows(height: Int) =
        ((body(height) / 2 - group) / row).coerceIn(0, QuadrantWidgetModelBuilder.ROWS_PER_GROUP)

    fun showFocusTarget(height: Int) = body(height) >= group
    fun showFocusHeader(height: Int) = body(height) >= header + group
}

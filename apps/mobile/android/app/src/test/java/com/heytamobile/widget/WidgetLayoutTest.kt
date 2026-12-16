package com.heytamobile.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetLayoutTest {
    // 与布局测量使用相同单位。加大文字会增加标题和行高。
    private val normal = WidgetLayout(inset = 8, header = 24, group = 20, row = 32)
    private val large = WidgetLayout(inset = 8, header = 48, group = 40, row = 48)

    @Test fun independentInstancesShowOnlyCompleteRows() {
        assertEquals(2, normal.listRows(110))
        assertEquals(5, normal.listRows(250))
        assertEquals(1, large.listRows(120))
        assertEquals(0, large.listRows(110))
        assertEquals(0, normal.listRows(0))
    }

    @Test fun quadrantsReserveSpaceForBothGroupHeadings() {
        assertEquals(1, normal.quadrantRows(180))
        assertEquals(2, normal.quadrantRows(240))
        assertEquals(0, large.quadrantRows(180))
    }

    @Test fun focusTargetYieldsToSessionTitle() {
        assertTrue(normal.showFocusTarget(76))
        assertFalse(normal.showFocusHeader(76))
        assertTrue(normal.showFocusHeader(110))
        assertFalse(large.showFocusTarget(76))
    }
}

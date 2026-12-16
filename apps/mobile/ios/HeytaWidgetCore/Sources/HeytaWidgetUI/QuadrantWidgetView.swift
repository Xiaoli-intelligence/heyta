import AppIntents
import SwiftUI

import HeytaWidgetCore

/** 四象限组件。 */
public struct QuadrantWidgetView<Intent: AppIntent>: View {
    let model: QuadrantWidgetModel
    let strings: WidgetStrings
    let toggleBuilder: (WidgetTaskRow) -> Intent

    public init(
        model: QuadrantWidgetModel,
        strings: WidgetStrings,
        toggleBuilder: @escaping (WidgetTaskRow) -> Intent
    ) {
        self.model = model
        self.strings = strings
        self.toggleBuilder = toggleBuilder
    }

    public var body: some View {
        if let message = WidgetStatusMessage.forState(model.state, model.totalCount, strings, empty: strings.nothingToday) {
            WidgetMessageView(message, title: strings.widgetTitleQuadrant)
        } else {
            VStack(spacing: WidgetLayout.sectionGap) {
                HStack(spacing: WidgetLayout.columnGap) {
                    cell(model.groups[0])
                    cell(model.groups[1])
                }
                Divider()
                HStack(spacing: WidgetLayout.columnGap) {
                    cell(model.groups[2])
                    cell(model.groups[3])
                }
            }
        }
    }

    private func cell(_ group: QuadrantWidgetGroup) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            WidgetHeaderView(
                title: strings.quadrant(group.slot),
                compactTitle: strings.compactQuadrant(group.slot),
                trailing: group.total == 0 ? nil : strings.counter(done: group.done, total: group.total)
            )
            WidgetRows(rows: group.rows, id: \.taskId) { row in
                WidgetTaskRowView(row: row, toggle: toggleBuilder(row), strings: strings)
            }
        }
    }
}

private extension QuadrantWidgetModel {
    /// 状态文案用的总数（四格之和）。
    var totalCount: Int { groups.reduce(0) { $0 + $1.total } }
}

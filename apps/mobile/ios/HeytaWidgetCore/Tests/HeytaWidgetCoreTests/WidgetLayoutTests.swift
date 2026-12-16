import XCTest
import HeytaWidgetCore
@testable import HeytaWidgetUI

final class WidgetLayoutTests: XCTestCase {
    func testRowsFitAvailableSpaceAndKeepWholeSnapshotCount() {
        let tasks = (0..<20).map { WidgetTask(id: "\($0)", title: "Task", isDone: $0 < 6) }
        let model = TodayWidgetModelBuilder.build(
            WidgetContent(state: .ready, dayStr: nil, payload: WidgetPayload(today: tasks), targets: [:])
        )
        let rows = WidgetLayout.visible(model.rows, height: 99, rowHeight: 30)
        XCTAssertEqual(rows.map(\.taskId), ["0", "1", "2"])
        XCTAssertEqual(model.totalCount, 20)
        XCTAssertEqual(model.doneCount, 6)
        XCTAssertEqual(WidgetLayout.visible(model.rows, height: 99, rowHeight: 40).count, 2)
        XCTAssertEqual(WidgetLayout.visible(model.rows, height: 350, rowHeight: 30).count, TodayWidgetModel.rowSlots)
        XCTAssertTrue(WidgetLayout.visible(model.rows, height: 0, rowHeight: 30).isEmpty)
        XCTAssertEqual(WidgetLayout.visible(model.rows, height: 26, rowHeight: 30).count, 1)
    }

    func testGallerySamplesAreLocalizedAndHaveFourPopulatedQuadrants() throws {
        let zh = WidgetStrings(language: .zh)
        let en = WidgetStrings(language: .en)
        for strings in [zh, en] {
            let sample = try XCTUnwrap(strings.previewContent.payload)
            XCTAssertEqual(sample.today.count, 3)
            XCTAssertEqual(sample.today.filter(\.isDone).count, 1)
            XCTAssertEqual(sample.quadrant?.values.filter { !$0.isEmpty }.count, 4)
            XCTAssertTrue(sample.habits?.contains { $0.doneToday } == true)
            XCTAssertEqual(sample.focus?.targetSeconds, 1500)
        }
        XCTAssertNotEqual(zh.previewContent.payload?.today.first?.title, en.previewContent.payload?.today.first?.title)
        XCTAssertNotEqual(zh.widgetTitleFocus, en.widgetTitleFocus)
        XCTAssertNotEqual(zh.widgetTitleQuadrant, en.widgetTitleQuadrant)
        XCTAssertNotEqual(en.openAppToShow, en.dataExpired)
        XCTAssertNotEqual(en.nothingToday, en.dataExpired)
    }

    func testTimelineRemovesStaleContentAndPendingActionsAtAuthenticatedExpiry() throws {
        let raw = try Data(contentsOf: GoldenFixtureTests.fixtureDir.appendingPathComponent("v1.golden.json"))
        let reader = WidgetSnapshotReader(keyProvider: { GoldenFixtureTests.testKey })
        let deadline = GoldenFixtureTests.testValidUntil
        let now = Date(timeIntervalSince1970: (deadline - 1) / 1000)
        let queue = WidgetIntentQueue([WidgetIntent(taskId: "a", targetIsDone: true, at: deadline - 2)])
        let current = reader.read(rawSnapshot: raw, queue: queue, now: deadline - 1)
        let timeline = current.timeline(from: now)
        XCTAssertEqual(timeline.map { $0.content.state }, [.ready, .stale])
        XCTAssertEqual(timeline.first?.content.targets, ["a": true])
        let expiry = try XCTUnwrap(timeline.last)
        XCTAssertEqual(expiry.date.timeIntervalSince1970, deadline / 1000)
        XCTAssertNil(expiry.content.payload)
        XCTAssertTrue(expiry.content.targets.isEmpty)
        XCTAssertEqual(current.timeline(from: expiry.date).map { $0.content.state }, [.stale])
        let expired = reader.read(rawSnapshot: raw, queue: queue, now: deadline)
        XCTAssertEqual(expired.timeline(from: expiry.date).map { $0.content.state }, [.stale])
        let locked = WidgetSnapshotReader(keyProvider: { nil }).read(rawSnapshot: raw, queue: queue, now: deadline - 1)
        XCTAssertEqual(locked.timeline(from: now).map { $0.content.state }, [.placeholder])
    }
}

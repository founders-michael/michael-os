import XCTest

/// Walks drag to reschedule against a running local server: an event made for the walk is pressed and dragged an hour
/// later, the server keeps the new time, and the event is deleted again.
final class CalendarDragUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor func testDragAnEventLater() throws {
        let environment = ProcessInfo.processInfo.environment
        let email = try XCTUnwrap(environment["MICHAEL_EMAIL"], "Set TEST_RUNNER_MICHAEL_EMAIL")
        let password = try XCTUnwrap(environment["MICHAEL_PASSWORD"], "Set TEST_RUNNER_MICHAEL_PASSWORD")
        let app = XCUIApplication()
        app.launch()
        app.signInIfNeeded(email: email, password: password)
        let tab = app.tabBars.firstMatch.buttons["Calendar"]
        XCTAssertTrue(tab.waitForExistence(timeout: 30))
        tab.tap()
        XCTAssertTrue(app.buttons["New event"].waitForExistence(timeout: 30))
        app.buttons["New event"].tap()
        let title = app.textFields["Title"]
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap()
        title.typeText("Drag walk")
        app.navigationBars.buttons["Save"].tap()
        let event = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Drag walk")).firstMatch
        XCTAssertTrue(event.waitForExistence(timeout: 20))
        let before = event.label
        attach(app, "before")

        // The grid draws an hour in 60 points at the default text size.
        let hour: CGFloat = 64
        let start = event.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
        start.press(forDuration: 0.8, thenDragTo: start.withOffset(CGVector(dx: 0, dy: hour)))
        let after = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND label != %@", "Drag walk", before)).firstMatch
        XCTAssertTrue(after.waitForExistence(timeout: 20), "The event shows a new time")
        attach(app, "after")
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Not moved")).firstMatch.exists)

        // Just after the save the grid reloads, and the block can report itself as not hittable for a moment.
        after.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["Delete event"].waitForExistence(timeout: 10))
        app.buttons["Delete event"].tap()
        app.buttons["Delete"].firstMatch.tap()
        XCTAssertTrue(after.waitForNonExistence(timeout: 20))
    }

    @MainActor private func attach(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

import XCTest

/// Walks the calendar's views against a running local server for an account with a timed and an untimed habit: the
/// day shows both, the week lists the days, the month opens a day.
final class CalendarViewsUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor func testDayWeekAndMonth() throws {
        let environment = ProcessInfo.processInfo.environment
        let email = try XCTUnwrap(environment["MICHAEL_EMAIL"], "Set TEST_RUNNER_MICHAEL_EMAIL")
        let password = try XCTUnwrap(environment["MICHAEL_PASSWORD"], "Set TEST_RUNNER_MICHAEL_PASSWORD")
        let timed = try XCTUnwrap(environment["MICHAEL_TIMED_HABIT"], "Set TEST_RUNNER_MICHAEL_TIMED_HABIT")
        let untimed = try XCTUnwrap(environment["MICHAEL_HABIT"], "Set TEST_RUNNER_MICHAEL_HABIT")
        let app = XCUIApplication()
        app.launch()
        app.signInIfNeeded(email: email, password: password)
        let tab = app.tabBars.firstMatch.buttons["Calendar"]
        XCTAssertTrue(tab.waitForExistence(timeout: 30))
        tab.tap()
        let week = app.buttons["Week"]
        XCTAssertTrue(week.waitForExistence(timeout: 30))
        let block = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "\(timed),")).firstMatch
        XCTAssertTrue(block.waitForExistence(timeout: 20), "The timed habit is on the grid")
        let chip = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "\(untimed), Habit")).firstMatch
        XCTAssertTrue(chip.exists, "The untimed habit is above the grid")
        attach(app, "day")

        week.tap()
        XCTAssertTrue(app.staticTexts["Nothing planned"].waitForExistence(timeout: 10) || chip.exists)
        attach(app, "week")

        app.buttons["Month"].tap()
        XCTAssertTrue(app.buttons["Next month"].waitForExistence(timeout: 10))
        attach(app, "month")
        app.buttons["Next month"].tap()
        let first = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", "Fri", "2027")).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 10), "The next month is shown")
        attach(app, "next-month")
        first.tap()
        XCTAssertTrue(app.buttons["Previous week"].waitForExistence(timeout: 10), "The day opens, with its week strip")
        XCTAssertTrue(first.waitForExistence(timeout: 10), "On the chosen date")
        attach(app, "opened-day")
    }

    @MainActor private func attach(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

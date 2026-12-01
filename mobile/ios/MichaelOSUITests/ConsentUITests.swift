import XCTest

/// Walks AI consent against a running local server, for an account that has not agreed: the first message opens the
/// consent sheet, Not now puts it back in the composer, Agree saves consent and sends it, and Settings withdraws it, so
/// the account ends as it started.
final class ConsentUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor func testConsentSheetAgreeAndWithdraw() throws {
        let environment = ProcessInfo.processInfo.environment
        let email = try XCTUnwrap(environment["MICHAEL_EMAIL"], "Set TEST_RUNNER_MICHAEL_EMAIL")
        let password = try XCTUnwrap(environment["MICHAEL_PASSWORD"], "Set TEST_RUNNER_MICHAEL_PASSWORD")
        let app = XCUIApplication()
        app.launch()
        app.signInIfNeeded(email: email, password: password)
        let michael = app.tabBars.firstMatch.buttons["Michael"]
        XCTAssertTrue(michael.waitForExistence(timeout: 30))
        michael.tap()

        let suggestion = app.buttons["What should I focus on today?"]
        XCTAssertTrue(suggestion.waitForExistence(timeout: 20))
        suggestion.tap()
        let title = app.staticTexts["Before you talk to Michael"]
        XCTAssertTrue(title.waitForExistence(timeout: 30), "The server refused without consent and the sheet opened")
        attach(app, "sheet")
        app.buttons["Not now"].tap()
        XCTAssertTrue(title.waitForNonExistence(timeout: 10))
        let composer = app.descendants(matching: .any)["Message Michael"]
        XCTAssertEqual(composer.value as? String, "What should I focus on today?", "Not now puts the message back")

        app.buttons["Send"].tap()
        XCTAssertTrue(title.waitForExistence(timeout: 30))
        app.buttons["consent.agree"].tap()
        XCTAssertTrue(title.waitForNonExistence(timeout: 20), "Agreeing closes the sheet")
        let user = app.staticTexts["You said: What should I focus on today?"]
        XCTAssertTrue(user.waitForExistence(timeout: 30), "The waiting message was sent")
        attach(app, "sent")

        app.tabBars.firstMatch.buttons["More"].tap()
        app.buttons["Settings"].tap()
        let row = app.staticTexts["AI processing"]
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        row.tap()
        let withdraw = app.buttons["Withdraw consent"]
        XCTAssertTrue(withdraw.waitForExistence(timeout: 20))
        attach(app, "settings-granted")
        withdraw.tap()
        XCTAssertTrue(app.buttons["Agree"].waitForExistence(timeout: 20), "Withdrawn, so Settings offers Agree")
        attach(app, "settings-withdrawn")
    }

    @MainActor private func attach(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

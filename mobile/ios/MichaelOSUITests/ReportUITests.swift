import XCTest

/// Walks Report against a running local server with a model behind it: a reply arrives, its menu reports it with a
/// reason and a note, and the sheet says it was sent. `npm run report:replies` shows what the server stored.
final class ReportUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor func testReportAReply() throws {
        let environment = ProcessInfo.processInfo.environment
        let email = try XCTUnwrap(environment["MICHAEL_EMAIL"], "Set TEST_RUNNER_MICHAEL_EMAIL")
        let password = try XCTUnwrap(environment["MICHAEL_PASSWORD"], "Set TEST_RUNNER_MICHAEL_PASSWORD")
        let app = XCUIApplication()
        app.launch()
        app.signInIfNeeded(email: email, password: password)
        let michael = app.tabBars.firstMatch.buttons["Michael"]
        XCTAssertTrue(michael.waitForExistence(timeout: 30))
        michael.tap()
        let newChat = app.buttons["New chat"]
        if newChat.waitForExistence(timeout: 5), newChat.isEnabled, !app.staticTexts["What would you like help with?"].exists {
            newChat.tap()
        }
        let suggestion = app.buttons["Summarize my weekly progress."]
        XCTAssertTrue(suggestion.waitForExistence(timeout: 10))
        suggestion.tap()
        let reply = app.descendants(matching: .any).matching(identifier: "chat.reply").firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 180), "Michael replied")
        let revealing = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: app.staticTexts["Responding"])
        wait(for: [revealing], timeout: 20)

        reply.press(forDuration: 1)
        let report = app.buttons["Report"]
        XCTAssertTrue(report.waitForExistence(timeout: 10), "The reply's menu offers Report")
        report.tap()
        let send = app.buttons["Send report"]
        XCTAssertTrue(send.waitForExistence(timeout: 10))
        XCTAssertFalse(send.isEnabled, "Nothing is sent until a reason is picked")
        app.buttons["It's wrong or made up"].tap()
        let note = app.textFields["Anything to add (optional)"]
        note.tap()
        note.typeText("Walk report from iOS")
        attach(app, "report")
        send.tap()
        XCTAssertTrue(app.staticTexts["Thanks for telling us"].waitForExistence(timeout: 20))
        attach(app, "sent")
        app.buttons["Done"].tap()
        XCTAssertTrue(send.waitForNonExistence(timeout: 10))
    }

    @MainActor private func attach(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

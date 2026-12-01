import XCTest

/// The account button in the My Day header opens Settings. Runs against a local server.
final class MyDayAccountUITests: XCTestCase {
    @MainActor func testAccountButtonOpensSettings() throws {
        let environment = ProcessInfo.processInfo.environment
        let email = try XCTUnwrap(environment["MICHAEL_EMAIL"], "Set TEST_RUNNER_MICHAEL_EMAIL")
        let password = try XCTUnwrap(environment["MICHAEL_PASSWORD"], "Set TEST_RUNNER_MICHAEL_PASSWORD")
        let app = XCUIApplication()
        app.launch()
        app.signInIfNeeded(email: email, password: password)
        let account = app.buttons["Account and settings"]
        XCTAssertTrue(account.waitForExistence(timeout: 30))
        XCTAssertEqual(account.label, "Account and settings")
        account.tap()
        XCTAssertTrue(app.staticTexts["AI processing"].waitForExistence(timeout: 15), "Settings is open")
    }
}

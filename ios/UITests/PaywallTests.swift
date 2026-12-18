import XCTest

/// The Epiphany Pro screen on the StoreKit test file; the picture is also the App Review image.
@MainActor
final class PaywallTests: XCTestCase {
    func testPaywallShowsPlansTrialAndRestore() {
        let app = XCUIApplication()
        app.launchArguments += ["UITEST_DEMO", "UITEST_PAYWALL", "-whats_new_seen_version", "99.0.0"]
        app.launch()
        // The map asks for the location behind the sheet, and the prompt would cover the picture.
        let deny = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Don’t Allow"]
        if deny.waitForExistence(timeout: 20) { deny.tap() }
        let price = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '14.99'")).firstMatch
        XCTAssertTrue(price.waitForExistence(timeout: 60), "yearly price")
        sleep(4)   // the sheet fades its plans in

        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "paywall"
        shot.lifetime = .keepAlways
        add(shot)
        // Apple words the plans, so read the whole screen once and print it when something is missing.
        let labels = (app.staticTexts.allElementsBoundByIndex + app.buttons.allElementsBoundByIndex).map(\.label)
        let screen = labels.joined(separator: " | ")
        for (what, pattern) in [("title", "Epiphany Pro"), ("monthly price", "[^0-9]1\\.99"), ("3-day trial", "(3|three)[ -]?days?"), ("free", "free"), ("restore", "restore")] {
            XCTAssertNotNil(screen.range(of: pattern, options: [.regularExpression, .caseInsensitive]), "\(what) missing from: \(screen)")
        }
    }
}

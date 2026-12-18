import XCTest

/// The Epiphany Pro screen on the StoreKit test file; the picture is also the App Review image.
@MainActor
final class PaywallTests: XCTestCase {
    func testPaywallShowsPlansTrialAndRestore() {
        let app = XCUIApplication()
        app.launchArguments += ["UITEST_DEMO", "UITEST_PAYWALL", "-whats_new_seen_version", "99.0.0"]
        app.launch()
        let text = { (part: String) in
            app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", part)).firstMatch
        }
        XCTAssertTrue(text("Epiphany Pro").waitForExistence(timeout: 30))
        XCTAssertTrue(text("14.99").waitForExistence(timeout: 20), "yearly price")
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "paywall"
        shot.lifetime = .keepAlways
        add(shot)
        XCTAssertTrue(text("1.99").exists, "monthly price")
        XCTAssertTrue(text("3 day").exists || text("3-day").exists || text("three day").exists, "the 3-day trial")
        XCTAssertTrue(text("Restore").exists, "restore purchases")
    }
}

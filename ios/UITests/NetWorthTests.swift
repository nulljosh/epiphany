import XCTest

/// The net worth card on the Portfolio tab, on the demo account's sample line.
@MainActor
final class NetWorthTests: XCTestCase {
    func testNetWorthShowsOnPortfolio() {
        let app = XCUIApplication()
        app.launchArguments += ["UITEST_DEMO", "-qaTab", "2", "-whats_new_seen_version", "99.0.0"]
        app.launch()
        let returns = app.staticTexts["Return against the S&P 500"]
        for _ in 0..<15 where !(returns.exists && returns.isHittable) {
            app.swipeUp()
            sleep(1)
        }
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "net-worth"
        shot.lifetime = .keepAlways
        add(shot)
        XCTAssertTrue(returns.exists, "no net worth card on Portfolio")
    }
}

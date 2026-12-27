import CoreLocation
import StoreKitTest
import XCTest

/// The Epiphany Pro screen on Epiphany.storekit, not Apple's sandbox, which can show an old trial for days; the picture is also the App Review image.
@MainActor
final class PaywallTests: XCTestCase {
    func testPaywallShowsPlansTrialAndRestore() throws {
        let store = try SKTestSession(configurationFileNamed: "Epiphany")
        store.resetToDefaultState()
        store.clearTransactions()
        store.disableDialogs = true
        let app = XCUIApplication()
        app.launchArguments += ["UITEST_DEMO", "UITEST_PAYWALL", "-whats_new_seen_version", "99.0.0"]
        app.launch()
        let price = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '14.99'")).firstMatch
        XCTAssertTrue(price.waitForExistence(timeout: 60), "yearly price")
        sleep(4)   // the sheet fades its plans in

        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "paywall"
        shot.lifetime = .keepAlways
        add(shot)
        // Apple words the plans, so read the whole screen once and print it when something is missing.
        // One snapshot: the live map behind the sheet changes while elements are read one at a time.
        let screen = labels(in: try app.snapshot()).joined(separator: " | ")
        for (what, pattern) in [("title", "Epiphany Pro"), ("monthly price", "[^0-9]1\\.99"), ("3-day trial", "(3|three)[ -]?days?"), ("free", "free"), ("restore", "restore")] {
            XCTAssertNotNil(screen.range(of: pattern, options: [.regularExpression, .caseInsensitive]), "\(what) missing from: \(screen)")
        }
    }

    /// The map's location button, on a phone placed in Vancouver. It lives here because CI runs only this UI test class.
    /// "The" sorts it after the paywall test, so its location prompt can't cover that picture.
    func testTheLocationButtonFindsYou() {
        XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: 49.2827, longitude: -123.1207))
        let app = XCUIApplication()
        app.launchArguments += ["UITEST_DEMO", "-whats_new_seen_version", "99.0.0"]
        app.launch()
        let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Allow While Using App"]
        XCTAssertTrue(allow.waitForExistence(timeout: 60), "location prompt")
        allow.tap()

        // The place name needs Apple's lookup; without it the button says "Current Location". New York means no fix.
        let found = app.buttons.matching(NSPredicate(format: "label == 'Current location' AND (value == 'Vancouver' OR value == 'Current Location')")).firstMatch
        XCTAssertTrue(found.waitForExistence(timeout: 60), "the map did not get the phone's location")
        // Each press is a step closer: region, city, street. The pictures show where the map went.
        // Found by its name alone: a press can change the place it says, and then the search above finds nothing.
        let button = app.buttons.matching(NSPredicate(format: "label == 'Current location'")).firstMatch
        for step in ["region", "city", "street"] {
            button.tap()
            sleep(5)
            let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            shot.name = "location-\(step)"
            shot.lifetime = .keepAlways
            add(shot)
        }
        XCTAssertEqual(app.state, .runningForeground)
    }

    private func labels(in element: XCUIElementSnapshot) -> [String] {
        (element.label.isEmpty ? [] : [element.label]) + element.children.flatMap { labels(in: $0) }
    }
}

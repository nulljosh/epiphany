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
        // Just after a simulator boots, the test store can be late and the sheet says "Subscription Unavailable". Open the app again.
        guard let first = waitFor(app, "the yearly price", { screen -> String? in
            let words = self.words(in: screen)
            if words.contains("Subscription Unavailable") { app.terminate(); sleep(10); app.launch() }
            return words.contains("14.99") ? words : nil
        }) else { return }
        sleep(4)   // the sheet fades its plans in

        picture("paywall")
        // Apple words the plans, so read the whole screen once and print it when something is missing.
        // One snapshot: the live map behind the sheet changes while elements are read one at a time.
        let screen = (try? app.snapshot()).map(words) ?? first
        for (what, pattern) in [("title", "Epiphany Pro"), ("monthly price", "[^0-9]1\\.99"), ("3-day trial", "(3|three)[ -]?days?"), ("free", "free"), ("restore", "restore")] {
            XCTAssertNotNil(screen.range(of: pattern, options: [.regularExpression, .caseInsensitive]), "\(what) missing from: \(screen)")
        }
    }

    /// The map's location button, on a phone placed in Vancouver. It lives here because CI runs only this UI test class.
    /// "The" sorts it after the paywall test, so its location prompt can't cover that picture.
    func testTheLocationButtonFindsYou() {
        XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: 49.2827, longitude: -123.1207))
        let app = XCUIApplication()
        // NetWorthTests swipes, and XCTest answers any prompt in its way with "Don't Allow". iOS then never asks again.
        app.resetAuthorizationStatus(for: .location)
        app.launchArguments += ["UITEST_DEMO", "-whats_new_seen_version", "99.0.0"]
        app.launch()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let allow = springboard.buttons["Allow While Using App"]
        XCTAssertTrue(allow.waitForExistence(timeout: 180), "location prompt")
        // A tap can be lost while the alert is still being drawn (seen on 2026-12-28: it was still up six minutes later).
        for _ in 0..<10 where allow.exists { allow.tap(); sleep(3) }

        // The place name needs Apple's lookup; without it the button says "Current Location". Langley means no fix.
        let places = ["Vancouver", "Current Location"]
        let found = waitFor(app, "the map did not get the phone's location") { screen in
            self.first(in: screen) { $0.elementType == .button && $0.label == "Current location" && places.contains($0.value as? String ?? "") }?.frame
        }
        guard let found else { return }
        // Each press is a step closer: region, city, street. The pictures show where the map went.
        // Pressed where it sits on the screen: asking the app for the button again can time out while the map moves,
        // and a press can change the place it says.
        let press = springboard.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: found.midX, dy: found.midY))
        for step in ["region", "city", "street"] {
            press.tap()
            sleep(5)
            picture("location-\(step)")
        }
        XCTAssertEqual(app.state, .runningForeground)
    }

    /// Reads the whole screen in one go, every few seconds, until `find` has an answer. On CI's Intel Macs the map keeps
    /// the app busy for minutes after it opens. A live query that times out fails the test by itself; a whole-screen read
    /// that times out is only tried again.
    private func waitFor<T>(_ app: XCUIApplication, _ what: String, minutes: Double = 6, file: StaticString = #filePath, line: UInt = #line,
                            _ find: (XCUIElementSnapshot) -> T?) -> T? {
        let end = Date().addingTimeInterval(minutes * 60)
        var last = "nothing could be read"
        repeat {
            if let screen = try? app.snapshot() {
                if let hit = find(screen) { return hit }
                last = words(in: screen)
            }
            sleep(3)
        } while Date() < end
        picture("missing")
        XCTFail("\(what), missing from: \(last)", file: file, line: line)
        return nil
    }

    private func picture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func first(in element: XCUIElementSnapshot, where fits: (XCUIElementSnapshot) -> Bool) -> XCUIElementSnapshot? {
        if fits(element) { return element }
        for child in element.children { if let hit = first(in: child, where: fits) { return hit } }
        return nil
    }

    private func words(in element: XCUIElementSnapshot) -> String { labels(in: element).joined(separator: " | ") }

    private func labels(in element: XCUIElementSnapshot) -> [String] {
        (element.label.isEmpty ? [] : [element.label]) + element.children.flatMap { labels(in: $0) }
    }
}

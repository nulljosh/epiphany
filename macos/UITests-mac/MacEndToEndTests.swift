import StoreKitTest
import XCTest

/// Walks the Mac app's sections, then checks the Epiphany Pro screen on Epiphany.storekit. No account, no real money.
@MainActor
final class MacEndToEndTests: XCTestCase {
    /// Portfolio is left out: it only shows when signed in.
    func testEverySectionOpens() {
        let app = launch()
        for (key, name, landmark) in [("1", "Situation", "Search location"), ("2", "Markets", "Search markets"),
                                      ("3", "People", "Search anyone"), ("5", "Settings", "Map Sources")] {
            app.typeKey(key, modifierFlags: .command)
            let screen = waitForText(landmark, in: app)
            XCTAssertTrue(screen.contains(landmark), "\(name) did not open: \(screen)")
        }
    }

    func testProScreenShowsPlansTrialAndRestore() throws {
        let store = try SKTestSession(configurationFileNamed: "Epiphany")
        store.resetToDefaultState()
        store.clearTransactions()
        store.disableDialogs = true
        let app = launch(["UITEST_PAYWALL"])
        let screen = waitForText("14.99", in: app)
        for (what, pattern) in [("title", "Epiphany Pro"), ("yearly price", "14\\.99"), ("monthly price", "[^0-9]1\\.99"), ("3-day trial", "(3|three)[ -]?days?"), ("free", "free"), ("restore", "restore")] {
            XCTAssertNotNil(screen.range(of: pattern, options: [.regularExpression, .caseInsensitive]), "\(what) missing from: \(screen)")
        }
    }

    private func launch(_ arguments: [String] = []) -> XCUIApplication {
        // By path, not bundle id, for the reason in MacScreenshot.
        let runner = Bundle(for: MacEndToEndTests.self).bundleURL
        let appURL = runner.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("Epiphany.app")
        let app = XCUIApplication(url: appURL)
        // UITEST_DEMO keeps test purchases away from the server.
        app.launchArguments += ["UITEST_DEMO", "-situation.mapLayer", "standard", "-ApplePersistenceIgnoreState", "YES"] + arguments
        app.launch()
        app.activate()
        // The splash covers the window first; the map's search field means it is gone.
        _ = waitForText("Search location", in: app)
        return app
    }

    /// Everything on screen, once the text shows up or a minute has passed.
    private func waitForText(_ text: String, in app: XCUIApplication) -> String {
        let deadline = Date().addingTimeInterval(60)
        var screen = ""
        repeat {
            // One snapshot: the live map changes while elements are read one at a time.
            if let snapshot = try? app.snapshot() { screen = texts(in: snapshot).joined(separator: " | ") }
            if screen.contains(text) { break }
            sleep(1)
        } while Date() < deadline
        return screen
    }

    /// The Mac puts a text's words in its value, the iPhone in its label.
    private func texts(in element: XCUIElementSnapshot) -> [String] {
        [element.label, element.value as? String ?? "", element.placeholderValue ?? ""].filter { !$0.isEmpty }
            + element.children.flatMap { texts(in: $0) }
    }
}

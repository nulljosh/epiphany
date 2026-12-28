import SwiftUI
import XCTest
@testable import Epiphany

/// Drags a window from wide to narrow and back, and times the work the app does for each step.
/// Runs on a Mac with a screen; the map loads its real pins, so it needs the network to be a fair check.
@MainActor
final class ResizeTests: XCTestCase {
    func testTheMapResizesFluidly() {
        assertFluid(SituationView().environment(AppState()), settle: 10)
    }

    func testMarketsResizesFluidly() {
        let state = AppState()
        state.stocks = (0..<60).map { Stock(symbol: "T\($0)", name: "Test \($0)", price: 100 + Double($0), changePercent: 1) }
        assertFluid(VStack(spacing: 0) {
            TickerBarView(appState: state)
            MarketsView()
        }.environment(state), settle: 5)
    }

    /// A screen draws 60 frames a second: the usual step has to fit in one, and 19 in 20 in two.
    private func assertFluid(_ view: some View, settle: TimeInterval, file: StaticString = #filePath, line: UInt = #line) {
        let window = DraggedWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
                                   styleMask: [.titled, .resizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let host = NSHostingView(rootView: view)
        host.sizingOptions = []
        window.contentView = host
        window.makeKeyAndOrderFront(nil)
        defer { window.close() }
        RunLoop.main.run(until: Date().addingTimeInterval(settle))

        window.isDragged = true
        var frames: [TimeInterval] = []
        for step in 1...120 {
            let shrink = CGFloat(step <= 60 ? step : 120 - step) * 5
            let start = ProcessInfo.processInfo.systemUptime
            window.setContentSize(NSSize(width: 1200 - shrink, height: 800 - shrink / 2))
            window.layoutIfNeeded()
            window.displayIfNeeded()
            // One pass, so state changed by the new size is redrawn inside the same step.
            _ = RunLoop.main.run(mode: .default, before: Date())
            frames.append(ProcessInfo.processInfo.systemUptime - start)
        }
        window.isDragged = false

        frames.sort()
        let usual = frames[frames.count / 2], slow = frames[frames.count * 95 / 100]
        XCTAssertLessThan(usual, 1.0 / 60, "the usual step is too slow", file: file, line: line)
        XCTAssertLessThan(slow, 1.0 / 30, "too many slow steps", file: file, line: line)
    }
}

/// Setting a window's size in code is not a live resize, so this one says it is, as a real drag would.
private final class DraggedWindow: NSWindow {
    var isDragged = false
    override var inLiveResize: Bool { isDragged }
}

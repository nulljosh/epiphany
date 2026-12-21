import XCTest
@testable import Epiphany

final class MoneyFlowTests: XCTestCase {
    private let rows = SpendGroup.rows(["housing": 900, "food": 300, "health": 4])

    func testBothSidesAddUpWithMoneyLeft() throws {
        let f = try XCTUnwrap(MoneyFlow(moneyIn: 2000, rows: rows, unsorted: 96))
        XCTAssertEqual(f.targets.map(\.name), ["Housing", "Food", "Health", "Not sorted yet", "Left over"])
        XCTAssertEqual(f.targets.map(\.amount).reduce(0, +), 2000, accuracy: 0.001)
        XCTAssertEqual(f.targets.map(\.h).reduce(0, +), f.sources.map(\.h).reduce(0, +), accuracy: 0.001)
        for (a, b) in zip(f.targets, f.targets.dropFirst()) { XCTAssertGreaterThanOrEqual(b.mid - a.mid, 22) }
    }

    func testSpendingPastWhatCameIn() throws {
        let f = try XCTUnwrap(MoneyFlow(moneyIn: 1000, rows: rows, unsorted: 0))
        XCTAssertEqual(f.sources.map(\.name), ["Money in", "Over what came in"])
        XCTAssertEqual(f.sources[1].amount, 204, accuracy: 0.001)
        XCTAssertFalse(f.targets.contains { $0.name == "Left over" })
        XCTAssertNil(MoneyFlow(moneyIn: 0, rows: [], unsorted: 0))
    }

    func testMoneyInByMonth() {
        let flow = [CashflowMonth(month: "2026-10", in: 5, out: 1), CashflowMonth(month: "2026-11", in: 2400, out: 1200)]
        XCTAssertEqual(MoneyFlow.moneyIn("2026-11", flow), 2400)
        XCTAssertEqual(MoneyFlow.moneyIn("2026-12", flow), 0)
    }

    func testStoriesSinceTheLastVisit() throws {
        let d = try XCTUnwrap(UserDefaults(suiteName: "StockSeenTests"))
        d.removePersistentDomain(forName: "StockSeenTests")
        let first = Date(timeIntervalSince1970: 1_780_000_000)
        XCTAssertNil(StockSeen.visit("AAPL", now: first, in: d))
        XCTAssertEqual(StockSeen.visit("AAPL", now: first.addingTimeInterval(60), in: d), first)
        let iso = ISO8601DateFormatter()
        let json = [-60.0, 30, 90].map { "{\"title\":\"t\($0)\",\"source\":\"s\",\"url\":\"u\($0)\",\"publishedAt\":\"\(iso.string(from: first.addingTimeInterval($0)))\"}" }
        let news = try JSONDecoder().decode([NewsArticle].self, from: Data("[\(json.joined(separator: ","))]".utf8))
        XCTAssertEqual(StockSeen.fresh(news, since: first).count, 2)
        XCTAssertTrue(StockSeen.fresh(news, since: nil).isEmpty)
        XCTAssertEqual(StockSeen.label(1), "1 new story")
    }
}

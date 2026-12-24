import XCTest
@testable import Epiphany

/// The same cases as src/utils/performance.test.js.
final class PerformanceTests: XCTestCase {
    private func series(_ rows: [(String, Double)]) -> [Performance.Point] {
        rows.map { Performance.Point(date: $0.0, value: $0.1) }
    }

    private var sample: [Performance.Point] {
        series([("2026-01-31", 100), ("2026-02-14", 110), ("2026-02-28", 120), ("2026-03-31", 108), ("2026-04-30", 129.6)])
    }

    func testSortsOldestFirstAndDropsRowsWithoutANumber() throws {
        let json = #"[{"snapshot_date":"2026-02-01","total_value":"5"},{"snapshot_date":"2026-01-01","total_value":null},{"snapshot_date":"2026-01-15","total_value":3}]"#
        XCTAssertEqual(try Performance.series(from: Data(json.utf8)), series([("2026-01-15", 3), ("2026-02-01", 5)]))
    }

    func testCustomRangeUsesTheLastSnapshotOnOrBeforeEachEnd() throws {
        let whole = try XCTUnwrap(Performance.change(sample, from: "2026-01-31"))
        XCTAssertEqual(whole.percent, 0.296, accuracy: 1e-9)
        XCTAssertEqual(whole.from, "2026-01-31")
        XCTAssertEqual(whole.to, "2026-04-30")
        let part = try XCTUnwrap(Performance.change(sample, from: "2026-02-14", to: "2026-02-28"))
        XCTAssertEqual(part.percent, 1.0 / 11, accuracy: 1e-9)
    }

    func testNoReturnBeforeTheHistoryOrOnOneDay() {
        XCTAssertNil(Performance.change(sample, from: "2025-12-01"))
        XCTAssertNil(Performance.change(sample, from: "2026-02-14", to: "2026-02-20"))
        XCTAssertNil(Performance.change([], from: "2026-01-01"))
    }

    func testRangeStartsClampToTheMonthEnd() {
        XCTAssertEqual(Performance.rangeStarts("2026-03-31").map { $0.from },["2026-02-28", "2025-12-31", "2026-01-01"])
        XCTAssertEqual(Performance.rangeStarts("2026-05-15").map { $0.from },["2026-04-15", "2026-02-15", "2026-01-01"])
    }

    func testPeriodsSetThePortfolioBesideTheSP500() throws {
        let you = series([("2025-12-31", 100), ("2026-02-28", 120), ("2026-03-31", 108), ("2026-04-30", 129.6)])
        let market = series([("2025-12-31", 100), ("2026-02-28", 105), ("2026-04-30", 110)])
        let periods = Performance.periods(you, benchmark: market, today: "2026-04-30")
        XCTAssertEqual(periods.map(\.label), ["1M", "3M", "YTD"])
        XCTAssertEqual(try XCTUnwrap(periods[0].portfolio), 0.08, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(periods[0].sp500), 110.0 / 105 - 1, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(periods[1].portfolio), 0.296, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(periods[2].sp500), 0.1, accuracy: 1e-9)
        XCTAssertNil(Performance.periods(you, benchmark: market, today: "2026-02-10")[0].portfolio)
    }

    func testMonthlyGridIsNewestYearFirstWithGapsBlank() throws {
        let grid = Performance.monthlyReturns(series([("2025-11-30", 100), ("2025-12-31", 110), ("2026-01-31", 99)]))
        XCTAssertEqual(grid.map(\.year), [2026, 2025])
        XCTAssertEqual(try XCTUnwrap(grid[0].months[0]), -0.1, accuracy: 1e-9)
        XCTAssertEqual(grid[0].months.compactMap { $0 }.count, 1)
        XCTAssertEqual(try XCTUnwrap(grid[1].months[11]), 0.1, accuracy: 1e-9)
        XCTAssertEqual(grid[1].months.compactMap { $0 }.count, 1)
        XCTAssertEqual(Performance.monthChanges(series([("2026-01-31", 100), ("2026-03-31", 120)])), [])
    }

    func testHitRate() {
        let you = series([("2025-12-31", 100), ("2026-01-31", 110), ("2026-02-28", 99)])
        let market = series([("2025-12-31", 100), ("2026-01-31", 105), ("2026-02-28", 90)])
        XCTAssertEqual(Performance.hitRate(you), Performance.Hits(hits: 1, months: 2))
        XCTAssertEqual(Performance.hitRate(you, benchmark: market), Performance.Hits(hits: 2, months: 2))
        XCTAssertNil(Performance.hitRate(series([("2026-01-31", 100)])))
    }
}

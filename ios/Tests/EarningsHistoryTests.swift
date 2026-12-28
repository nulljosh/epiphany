import XCTest
@testable import Epiphany

final class EarningsHistoryTests: XCTestCase {
    func testVerdict() throws {
        let json = #"[{"quarter":"Q2 2026","actual":2.02,"estimate":1.89,"surprise":6.74},{"quarter":"Q1 2026","actual":2.1,"estimate":2.2,"surprise":-4.5},{"quarter":"Q4 2025","actual":1,"estimate":1,"surprise":null}]"#
        let q = try JSONDecoder().decode([EarningsQuarter].self, from: Data(json.utf8))
        XCTAssertEqual(q.map(\.verdict), ["Beat 6.7%", "Missed 4.5%", "Beat"])
    }

    func testAnalystUpside() throws {
        let t = try JSONDecoder().decode(AnalystTarget.self, from: Data(#"{"mean":605.12,"high":870,"low":440,"count":53,"consensus":"strong buy"}"#.utf8))
        XCTAssertEqual(t.upside(from: 530), 14.17, accuracy: 0.01)
    }

    func testChartMetricPoints() throws {
        let json = #"{"marketCap":[{"date":"2026-06-30","value":3000000000000},{"date":"2026-09-30","value":3200000000000}],"pe":[{"date":"2026-09-30","value":31.2}]}"#
        let v = try JSONDecoder().decode(ValuationHistory.self, from: Data(json.utf8))
        XCTAssertNil(v.points(for: .price))
        XCTAssertEqual(v.points(for: .marketCap)?.count, 2)
        XCTAssertNil(v.points(for: .pe)) // one quarter is not a chart
    }

    func testRangesUnderAYearFollowByDay() throws {
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-21T12:00:00Z"))
        let days = (0..<200).reversed().map { back in
            ValuationHistory.Point(date: now.addingTimeInterval(-86400 * Double(back)).formatted(.iso8601.year().month().day()), value: 1)
        }
        let quarters: [ValuationHistory.Point] = [.init(date: "2026-06-30", value: 1), .init(date: "2026-09-30", value: 1)]
        let v = ValuationHistory(marketCap: quarters, pe: quarters, daily: .init(marketCap: days, pe: []))
        func shown(_ range: String) -> [String]? { v.points(for: .marketCap, range: range, now: now)?.map(\.date) }
        XCTAssertEqual(shown("live"), ["2026-12-20", "2026-12-21"])
        XCTAssertEqual(shown("1mo")?.count, 8)
        XCTAssertEqual(shown("1mo")?.first, "2026-11-20")
        XCTAssertEqual(shown("3mo")?.first, "2026-09-20")
        XCTAssertEqual(shown("3mo")?.last, "2026-12-21")
        XCTAssertEqual(shown("1y"), ["2026-06-30", "2026-09-30"])
        XCTAssertEqual(v.points(for: .pe, range: "1mo", now: now)?.count, 2) // no daily P/E: the quarters
    }

    func testLongRangesShowOneBarAYear() throws {
        let dates = ["2018-12-31", "2023-12-31", "2024-12-31", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"]
        let v = ValuationHistory(marketCap: dates.map { .init(date: $0, value: 1) }, pe: [])
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-21T12:00:00Z"))
        func shown(_ range: String) -> [String]? { v.points(for: .marketCap, range: range, now: now)?.map(\.date) }
        XCTAssertEqual(shown("max"), ["2018-12-31", "2023-12-31", "2024-12-31", "2025-12-31", "2026-09-30"])
        XCTAssertEqual(shown("5y"), ["2023-12-31", "2024-12-31", "2025-12-31", "2026-09-30"])
        XCTAssertEqual(shown("1y"), ["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"])
    }
}

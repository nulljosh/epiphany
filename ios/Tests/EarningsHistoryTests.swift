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
}

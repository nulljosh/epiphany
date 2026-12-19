import XCTest
@testable import Epiphany

final class TopSpendingTests: XCTestCase {
    func testYearToDate() throws {
        let json = #"[{"month":"Dec","sortKey":"2025-12","total":999,"categories":{"food":999}},{"month":"Jul","sortKey":"2026-07","total":6800,"categories":{"food":260,"coffee":40,"housing":1500,"uncategorized":5000}},{"month":"Aug","sortKey":"2026-08","total":250,"categories":{"food":200,"vape":50}}]"#
        let months = try JSONDecoder().decode([FinanceData.SpendingMonth].self, from: Data(json.utf8))
        let ytd = TopSpending.yearToDate(months, year: 2026)
        XCTAssertEqual(ytd.months, 2)
        XCTAssertEqual(ytd.rows.map(\.name), ["Housing", "Food", "Fun"])
        XCTAssertEqual(ytd.rows.map(\.amount), [1500, 500, 50])
    }
}

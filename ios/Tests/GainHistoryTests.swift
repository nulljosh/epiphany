import XCTest
@testable import Epiphany

final class GainHistoryTests: XCTestCase {
    func testPointsAreOldestFirstAndSkipDaysWithoutCost() throws {
        let json = """
        [{"snapshot_date":"2026-01-03","holdings":{"market":120,"cost":100}},
         {"snapshot_date":"2026-01-02","holdings":"{\\"market\\":90,\\"cost\\":100}"},
         {"snapshot_date":"2026-01-01","holdings":null}]
        """
        let points = try GainPoint.points(from: Data(json.utf8))
        XCTAssertEqual(points.map(\.market), [90, 120])
        XCTAssertEqual(points.map(\.cost), [100, 100])
    }
}

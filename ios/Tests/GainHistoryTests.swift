import XCTest
@testable import Epiphany

final class GainHistoryTests: XCTestCase {
    func testOldestFirstAndSkipsDaysWithoutCost() throws {
        let json = #"[{"snapshot_date":"2026-12-03","holdings":{"market":120,"cost":100}},{"snapshot_date":"2026-12-02","holdings":null},{"snapshot_date":"2026-12-01","holdings":"{\"market\":90,\"cost\":100}"}]"#
        let points = try GainHistory.points(from: Data(json.utf8))
        XCTAssertEqual(points.map(\.market), [90, 120])
        XCTAssertEqual(points.map(\.cost), [100, 100])
    }
}

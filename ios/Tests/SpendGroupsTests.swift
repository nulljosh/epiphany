import XCTest
@testable import Epiphany

final class SpendGroupsTests: XCTestCase {
    func testRollsSmallCategoriesIntoGroups() {
        let month: [String: Double] = ["food": 100, "starbucks": 30, "coffee": 20, "vape": 40, "etransfer_friends": 60, "uncategorized": 500, "other": 10]
        let rows = SpendGroup.rows(month)
        XCTAssertEqual(rows.map(\.group), [.food, .transfers, .fun])
        XCTAssertEqual(rows.map(\.amount), [150, 60, 40])
        XCTAssertEqual(rows[0].share, 0.6, accuracy: 0.0001)   // of the 250 that is sorted, not of 760
        XCTAssertEqual(SpendGroup.unsorted(month), 510)
    }

    func testNothingSorted() {
        XCTAssertTrue(SpendGroup.rows(["uncategorized": 5]).isEmpty)
        XCTAssertTrue(SpendGroup.rows([:]).isEmpty)
    }

    func testNegativeMoneyPutsTheMinusFirst() {
        XCTAssertEqual(CurrencyFormatter.formatPrice(-12.5), "-$12.50")
        XCTAssertEqual(CurrencyFormatter.formatPrice(1234.5), "$1,234.50")
    }

    func testPeoplePhotosSkipAnyoneWithoutOne() {
        let json = #"{"query":{"pages":{"1":{"title":"Lisa Su","thumbnail":{"source":"https://x.org/l.jpg"}},"2":{"title":"No Photo"}}}}"#
        XCTAssertEqual(PeopleExamples.parse(Data(json.utf8)), ["Lisa Su": URL(string: "https://x.org/l.jpg")!])
        XCTAssertTrue(PeopleExamples.parse(Data()).isEmpty)
    }
}

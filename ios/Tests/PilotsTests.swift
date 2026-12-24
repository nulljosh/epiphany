import XCTest
@testable import Epiphany

final class PilotsTests: XCTestCase {
    func testDecodesAPilotAndFindsSharedHoldings() throws {
        let json = """
        {"id":"berkshire","name":"Warren Buffett","fund":"Berkshire Hathaway","cik":"1067983","filedAt":"2026-11-14",
         "quarterEnd":"2026-09-30","filing":"https://www.sec.gov/","newFiling":true,"positions":40,"topWeight":0.8,
         "holdings":[{"ticker":"AAPL","name":"APPLE INC","weight":0.5},{"ticker":null,"name":"UNLISTED CO","weight":0.3}],
         "returnSince":0.0512,"spySince":null}
        """
        let pilot = try JSONDecoder().decode(Pilot.self, from: Data(json.utf8))
        XCTAssertEqual(pilot.shared(with: ["AAPL", "TD"]), ["AAPL"])
        XCTAssertEqual(pilot.shared(with: ["TD"]), [])
        XCTAssertEqual(Pilot.percent(pilot.returnSince), "+5.1%")
        XCTAssertEqual(Pilot.percent(pilot.spySince), "n/a")
    }

    func testOnlyAChangedFilingIsNew() {
        let pilot = Pilot(id: "berkshire", name: "Warren Buffett", fund: "Berkshire Hathaway", filedAt: "2026-11-14",
                          quarterEnd: "2026-09-30", filing: "https://www.sec.gov/2/", newFiling: true, positions: 40,
                          topWeight: 0.8, holdings: [], returnSince: nil, spySince: nil)
        XCTAssertTrue(AlertWatcher.newFilings([pilot], seen: [:]).isEmpty)
        XCTAssertTrue(AlertWatcher.newFilings([pilot], seen: ["berkshire": "https://www.sec.gov/2/"]).isEmpty)
        XCTAssertEqual(AlertWatcher.newFilings([pilot], seen: ["berkshire": "https://www.sec.gov/1/"]).map(\.id), ["berkshire"])
    }
}

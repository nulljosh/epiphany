import XCTest
@testable import Epiphany

final class HazardAndBillAlertsTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_790_000_000)

    private func quake(_ magnitude: Double, hoursAgo: Double) -> Earthquake {
        let ms = Int((now.timeIntervalSince1970 - hoursAgo * 3600) * 1000)
        return Earthquake(id: "q", title: "q", magnitude: magnitude, latitude: 49, longitude: -123, depthKm: nil, place: "Offshore", occurredAt: "\(ms)")
    }

    private func warning(_ title: String, _ severity: String) -> WeatherAlert {
        WeatherAlert(id: title, title: title, severity: severity, summary: nil, effectiveAt: nil, expiresAt: nil)
    }

    private func fire(_ lat: Double, _ confidence: String?) -> Wildfire {
        Wildfire(lat: lat, lon: -123, confidence: confidence, brightness: nil, date: nil, time: nil)
    }

    func testOnlyBigRecentSevereAndCloseHazardsCount() {
        let found = AlertWatcher.hazards(
            quakes: [quake(3.9, hoursAgo: 1), quake(4, hoursAgo: 1), quake(6, hoursAgo: 20)],
            weather: [warning("Wind", "Severe"), warning("Fog", "Minor")],
            fires: [fire(49.2, "n"), fire(49.05, "l")], lat: 49, lon: -123, now: now)
        XCTAssertEqual(found.map(\.title), ["M4.0 earthquake", "Wind", "Wildfire nearby"])
        XCTAssertEqual(found.last?.body, "About 22 km away.")
    }

    func testFarFireStaysQuiet() {
        XCTAssertEqual(AlertWatcher.hazards(quakes: [], weather: [], fires: [fire(50, nil)], lat: 49, lon: -123, now: now), [])
    }

    func testBillRemindersFireTheMorningBefore() {
        let cal = Calendar.current
        let today = cal.date(from: DateComponents(year: 2026, month: 10, day: 20, hour: 12))!
        func bill(_ name: String, _ date: String) -> RecurringCharge {
            RecurringCharge(merchant: name, name: name, amount: 40, cadence: "yearly", nextDate: date, priceDelta: 0)
        }
        // Tomorrow's bill is skipped: its 9am reminder has already gone by.
        let r = AlertWatcher.billReminders([bill("Rent", "2026-11-01"), bill("Phone", "2026-10-25"), bill("Gym", "2026-10-21")], now: today)
        XCTAssertEqual(r.map(\.title), ["Phone is due tomorrow", "Rent is due tomorrow"])
        XCTAssertEqual(r.first?.date, cal.date(from: DateComponents(year: 2026, month: 10, day: 24, hour: 9)))
        XCTAssertEqual(r.first?.body, "About $40.00.")
    }
}

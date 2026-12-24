import MapKit
import XCTest
@testable import Epiphany

final class MapFitTests: XCTestCase {
    private let home = MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: 49, longitude: -122),
        span: MKCoordinateSpan(latitudeDelta: 0.08, longitudeDelta: 0.08)
    )

    private func east(_ degrees: Double) -> CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: 49, longitude: -122 + degrees)
    }

    func testZoomsOutToTheNearestFewEvents() throws {
        let fitted = try XCTUnwrap(regionShowingEvents([east(0.5), east(0.1), east(-0.2)], around: home, want: 2))
        XCTAssertEqual(fitted.span.latitudeDelta, 0.48, accuracy: 0.0001)
        XCTAssertEqual(fitted.center.longitude, -122)
    }

    func testStaysPutWhenEventsAlreadyShowOrNoneAreNear() {
        XCTAssertNil(regionShowingEvents([east(0.01), east(0.02)], around: home, want: 2))
        XCTAssertNil(regionShowingEvents([east(5)], around: home))
        XCTAssertNil(regionShowingEvents([], around: home))
    }
}

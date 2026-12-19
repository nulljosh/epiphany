import XCTest
@testable import Epiphany

final class TickerGlideTests: XCTestCase {
    private let start = Date(timeIntervalSinceReferenceDate: 0)

    func testStartsStillAndSettlesWhereAScrollViewWould() {
        let glide = TickerGlide(velocity: 1000, start: start)
        XCTAssertEqual(glide.distance(at: start), 0)
        XCTAssertEqual(glide.distance(at: start.addingTimeInterval(10)), 500, accuracy: 1)
    }

    func testKeepsTheDirectionOfTheSwipeAndOnlySlowsDown() {
        let glide = TickerGlide(velocity: -1000, start: start)
        let steps = (0...4).map { glide.distance(at: start.addingTimeInterval(Double($0) * 0.2)) }
        let moves = zip(steps, steps.dropFirst()).map { $0 - $1 }
        XCTAssertTrue(moves.allSatisfy { $0 > 0 })
        XCTAssertEqual(moves, moves.sorted(by: >))
    }

    func testATapOpensAStockOnceTheTapeHasStopped() {
        let glide = TickerGlide(velocity: 800, start: start)
        XCTAssertTrue(glide.isMoving(at: start.addingTimeInterval(0.5)))
        XCTAssertFalse(glide.isMoving(at: start.addingTimeInterval(3)))
    }
}

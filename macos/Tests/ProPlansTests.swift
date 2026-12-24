import StoreKit
import StoreKitTest
import XCTest
@testable import Epiphany

/// Epiphany Pro on the iPhone app's Epiphany.storekit: the prices, the trial and a purchase. No real money, no App Store.
@MainActor
final class ProPlansTests: XCTestCase {
    func testPlansShowTheRightPriceAndCanBeBought() async throws {
        let store = try SKTestSession(configurationFileNamed: "Epiphany")
        store.resetToDefaultState()
        store.clearTransactions()
        store.disableDialogs = true
        defer { store.clearTransactions() }

        let plans = try await Product.products(for: ProPlans.ids)
        XCTAssertEqual(Set(plans.map(\.id)), Set(ProPlans.ids))
        for (id, price) in [("com.heyitsmejosh.epiphany.pro.yearly", 14.99), ("com.heyitsmejosh.epiphany.pro.monthly", 1.99)] {
            let plan = try XCTUnwrap(plans.first { $0.id == id })
            XCTAssertEqual(NSDecimalNumber(decimal: plan.price).doubleValue, price, accuracy: 0.001, id)
            let trial = try XCTUnwrap(plan.subscription?.introductoryOffer, id)
            XCTAssertEqual(trial.paymentMode, .freeTrial, id)
            XCTAssertEqual(trial.period.value, 3, id)
            XCTAssertEqual(trial.period.unit, .day, id)
        }

        let monthly = try XCTUnwrap(plans.first { $0.id == "com.heyitsmejosh.epiphany.pro.monthly" })
        guard case .success(.verified(let bought)) = try await monthly.purchase() else {
            return XCTFail("the purchase did not go through")
        }
        XCTAssertEqual(bought.productID, monthly.id)
        await bought.finish()
    }
}

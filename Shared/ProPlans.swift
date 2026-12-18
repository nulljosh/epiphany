import StoreKit
import SwiftUI

/// Epiphany Pro in the App Store: monthly or yearly, 3 days free. Apple takes the payment; the server checks the
/// transaction with Apple (POST /api/iap) and puts Pro on the account, so it works on the web too.
enum ProPlans {
    static let ids = ["com.heyitsmejosh.epiphany.pro.yearly", "com.heyitsmejosh.epiphany.pro.monthly"]

    /// Finishes the transaction only after the server has it, so a failed claim is tried again at the next launch.
    @MainActor
    static func claim(_ result: VerificationResult<StoreKit.Transaction>) async throws -> Bool {
        guard case .verified(let tx) = result, ids.contains(tx.productID), tx.revocationDate == nil else { return false }
        try await EpiphanyAPI.shared.claimPurchase(["transactionId": String(tx.id)])
        await tx.finish()
        return true
    }

    /// What this Apple ID already owns: a live plan, or the app itself from when it cost $1 (Pro for life).
    @MainActor
    static func claimOwned() async -> Bool {
        for await result in StoreKit.Transaction.currentEntitlements {
            if (try? await claim(result)) == true { return true }
        }
        // Production only: the sandbox gives every tester the same made-up purchase date.
        guard case .verified(let app)? = try? await AppTransaction.shared, app.environment == .production else { return false }
        do {
            try await EpiphanyAPI.shared.claimPurchase(["appTransactionId": app.appTransactionID])
            return true
        } catch { return false }
    }
}

/// Apple draws the plans, the trial line, Restore and the terms.
struct ProPlansView: View {
    let onPro: @MainActor () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var problem: String?

    var body: some View {
        SubscriptionStoreView(productIDs: ProPlans.ids) {
            VStack(spacing: 12) {
                Image(systemName: "chart.line.uptrend.xyaxis")
                    .font(.system(size: 44))
                    .foregroundStyle(Color.accentColor)
                    .accessibilityHidden(true)
                Text("Epiphany Pro").font(.largeTitle.bold())
                Text("Live prices, the full signal suite, price alerts, the Daily Brief, the People tracker and brokerage sync.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
                if let problem {
                    Text(problem).font(.callout).foregroundStyle(.red).multilineTextAlignment(.center)
                }
            }
            .padding(24)
        }
        .subscriptionStoreControlStyle(.picker)
        .subscriptionStoreButtonLabel(.multiline)
        .subscriptionStorePolicyDestination(url: URL(string: "https://epiphany.jaybulb.com/privacy.html")!, for: .privacyPolicy)
        .subscriptionStorePolicyDestination(url: URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!, for: .termsOfService)
        .storeButton(.visible, for: .restorePurchases)
        .storeButton(.visible, for: .cancellation)
        .onInAppPurchaseCompletion { _, result in
            guard case .success(.success(let purchase)) = result else { return }
            do {
                guard try await ProPlans.claim(purchase) else { return }
                await onPro()
                dismiss()
            } catch {
                problem = "Apple took the purchase, but your account was not updated yet. Open Epiphany again to finish, you will not be charged twice."
            }
        }
        #if os(macOS)
        .frame(width: 460, height: 620)
        #endif
    }
}

extension View {
    /// Claims what the Apple ID owns at sign-in, then renewals and Ask to Buy approvals while the app is open.
    func claimsPurchases(email: String?, isPro: Bool, onPro: @escaping @MainActor () async -> Void) -> some View {
        task(id: email) {
            guard email != nil, !CommandLine.arguments.contains("UITEST_DEMO") else { return }
            if !isPro, await ProPlans.claimOwned() { await onPro() }
            for await update in StoreKit.Transaction.updates {
                if (try? await ProPlans.claim(update)) == true { await onPro() }
            }
        }
    }
}

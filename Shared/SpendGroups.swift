import SwiftUI

/// Statement categories are fine-grained (starbucks, coffee, vape, etransfer_friends) because budget lines link to
/// them. Nobody wants to read twenty of them, so everything on screen is rolled up into these nine groups, each with
/// its own fixed colour. Display only: the saved categories never change. Mirrors src/utils/spendGroups.js.
enum SpendGroup: String, CaseIterable, Identifiable {
    case food = "Food", groceries = "Groceries", housing = "Housing", bills = "Bills", shopping = "Shopping"
    case transport = "Transport", health = "Health", fun = "Fun", transfers = "Transfers"

    var id: String { rawValue }

    var categories: [String] {
        switch self {
        case .food: ["food", "coffee", "starbucks"]
        case .groceries: ["groceries"]
        case .housing: ["housing", "rent"]
        case .bills: ["utilities", "insurance", "subscriptions", "apps", "services", "laundry"]
        case .shopping: ["shopping", "tech", "pets"]
        case .transport: ["transport", "transit", "gas", "auto"]
        case .health: ["health", "pharmacy", "fitness"]
        case .fun: ["entertainment", "vape", "vaping", "alcohol", "liquor", "cannabis"]
        case .transfers: ["transfers", "inter_account", "etransfer_friends", "atm_withdrawals"]
        }
    }

    var color: Color {
        switch self {
        case .food: Color(red: 0.19, green: 0.82, blue: 0.35)
        case .groceries: Color(red: 0.12, green: 0.56, blue: 0.24)
        case .housing: Color(red: 0, green: 0.44, blue: 0.89)
        case .bills: Color(white: 0.56)
        case .shopping: Color(red: 1, green: 0.39, blue: 0.51)
        case .transport: Color(red: 1, green: 0.62, blue: 0.04)
        case .health: Color(red: 0.49, green: 0.77, blue: 1)
        case .fun: Color(red: 1, green: 0.27, blue: 0.23)
        case .transfers: Color(red: 0.64, green: 0.52, blue: 0.37)
        }
    }

    private static let byCategory = Dictionary(uniqueKeysWithValues: allCases.flatMap { g in g.categories.map { ($0, g) } })

    /// The group a category belongs to, or nil when nobody has sorted it yet (uncategorized, other, unknown).
    static func of(_ category: String?) -> SpendGroup? { category.flatMap { byCategory[$0.lowercased()] } }

    struct Row: Identifiable, Equatable {
        let group: SpendGroup
        let amount: Double
        let share: Double
        var id: SpendGroup { group }
    }

    /// One month's categories as groups, biggest first. Shares are of the sorted money only.
    static func rows(_ categories: [String: Double]) -> [Row] {
        var sums: [SpendGroup: Double] = [:]
        for (category, amount) in categories where amount > 0 {
            if let group = of(category) { sums[group, default: 0] += amount }
        }
        let total = sums.values.reduce(0, +)
        return sums.sorted { $0.value > $1.value }.map { Row(group: $0.key, amount: $0.value, share: $0.value / total) }
    }

    /// Spending no group covers yet.
    static func unsorted(_ categories: [String: Double]) -> Double {
        categories.filter { $0.value > 0 && of($0.key) == nil }.values.reduce(0, +)
    }

    /// A single category as a short button label: "Coffee", "E-transfers", "Cash".
    static func label(_ category: String) -> String {
        switch category {
        case "etransfer_friends": "E-transfers"
        case "atm_withdrawals": "Cash"
        case "inter_account": "Own accounts"
        default: category.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }
}

/// The colour key under a spending chart. A grid, so names wrap to a new row instead of running off the edge.
struct SpendGroupLegend: View {
    let months: [FinanceData.SpendingMonth]

    var body: some View {
        let used = Set(months.flatMap { SpendGroup.rows($0.categories).map(\.group) })
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 88), alignment: .leading)], alignment: .leading, spacing: 6) {
            ForEach(SpendGroup.allCases.filter(used.contains)) { group in
                HStack(spacing: 5) {
                    RoundedRectangle(cornerRadius: 2).fill(group.color).frame(width: 8, height: 8)
                    Text(group.rawValue).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }
            }
        }
    }
}

import SwiftUI

enum TopSpending {
    /// This year's spending per group across statement months, biggest first, leaving out what is not sorted yet.
    /// Mirrors yearToDate in moneyGlance.js.
    static func yearToDate(_ months: [FinanceData.SpendingMonth], year: Int = Calendar.current.component(.year, from: .now), top n: Int = 3) -> (months: Int, rows: [(name: String, amount: Double)]) {
        let these = months.filter { $0.sortKey.hasPrefix("\(year)-") }
        var sums: [String: Double] = [:]
        for m in these { for r in SpendGroup.rows(m.categories) { sums[r.group.rawValue, default: 0] += r.amount } }
        return (these.count, sums.sorted { $0.value > $1.value }.prefix(n).map { (name: $0.key, amount: $0.value) })
    }
}

/// "So far this year": the biggest category this year, then the next two.
struct YearToDateCard: View {
    let months: [FinanceData.SpendingMonth]

    var body: some View {
        let ytd = TopSpending.yearToDate(months)
        if let first = ytd.rows.first {
            VStack(alignment: .leading, spacing: 6) {
                Text("So Far This Year").font(.headline)
                Text("\(CurrencyFormatter.formatPrice(first.amount)) on \(first.name) across \(ytd.months) \(ytd.months == 1 ? "statement" : "statements")")
                    .font(.subheadline.weight(.semibold))
                ForEach(ytd.rows.dropFirst(), id: \.name) { r in
                    HStack {
                        Text(r.name)
                        Spacer()
                        Text(CurrencyFormatter.formatPrice(r.amount)).monospacedDigit()
                    }
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                }
            }
            .padding()
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
        }
    }
}

/// One statement month from what came in to where it went. A month with no money in on file falls back to one stacked bar of groups and a legend with each share, with arrows to step back
/// through older months. `months` is newest first.
struct TopSpendingBar: View {
    let months: [FinanceData.SpendingMonth]
    var cashflow: [CashflowMonth] = []
    @State private var index = 0

    var body: some View {
        if !months.isEmpty {
            let month = months[min(index, months.count - 1)]
            let rows = SpendGroup.rows(month.categories)
            let unsorted = SpendGroup.unsorted(month.categories)
            let moneyIn = MoneyFlow.moneyIn(month.sortKey, cashflow)
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("\(moneyIn > 0 ? "Where It Went" : "Top Spending"), \(month.month)").font(.headline)
                    Spacer()
                    Button { index += 1 } label: { Image(systemName: "chevron.left") }
                        .disabled(index >= months.count - 1).accessibilityLabel("Older month")
                    Button { index -= 1 } label: { Image(systemName: "chevron.right") }
                        .disabled(index == 0).accessibilityLabel("Newer month")
                }
                .buttonStyle(.borderless)
                if moneyIn > 0, let flow = MoneyFlow(moneyIn: moneyIn, rows: rows, unsorted: unsorted) {
                    MoneyFlowView(flow: flow)
                } else if rows.isEmpty {
                    Text(unsorted > 0 ? "Nothing sorted this month" : "No spending this month").font(.caption).foregroundStyle(.secondary)
                } else {
                    GeometryReader { g in
                        HStack(spacing: 2) {
                            ForEach(rows) { r in
                                r.group.color.frame(width: max(0, (g.size.width - CGFloat(rows.count - 1) * 2) * r.share))
                            }
                        }
                    }
                    .frame(height: 14)
                    .clipShape(Capsule())
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 8) {
                        ForEach(rows) { r in
                            HStack(spacing: 6) {
                                RoundedRectangle(cornerRadius: 2).fill(r.group.color).frame(width: 8, height: 8)
                                Text(r.group.rawValue)
                                Spacer()
                                Text("\(Int((r.share * 100).rounded()))%").foregroundStyle(.secondary).monospacedDigit()
                            }
                            .font(.caption)
                        }
                    }
                }
                if unsorted > 0, moneyIn == 0 {
                    Text("\(CurrencyFormatter.formatPrice(unsorted)) not sorted yet, left out of the shares above")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .padding()
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
        }
    }
}

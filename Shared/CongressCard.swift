import SwiftUI

/// One stock trade report from a US House member. Mirrors /api/congress.
struct CongressFiling: Decodable, Identifiable {
    struct Trade: Decodable {
        let ticker: String
        let type: String
        let date: String
        let amount: String

        var verb: String {
            switch type {
            case "buy": return "Bought"
            case "sell": return "Sold"
            default: return "Exchanged"
            }
        }
    }

    let id: String
    let name: String
    let district: String
    let filedAt: String
    let filing: String
    let trades: [Trade]
}

/// Congress trades, the same on iOS and macOS: the latest reports, with the tickers you also hold in blue.
/// Read only. Mirrors CongressCard.jsx.
struct CongressCard: View {
    let holdings: [Portfolio.Holding]
    @State private var filings: [CongressFiling]?
    @State private var failed = false
    private static let shown = 4

    var body: some View {
        if !failed { // a missing card beats a broken one
            let mine = Set(holdings.map { $0.symbol.uppercased() })
            VStack(alignment: .leading, spacing: 10) {
                Text("Congress trades").font(.headline)
                Text("US House members and their families, read from their latest reports. A report can come weeks after the trade.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if let filings {
                    ForEach(filings) { filing in
                        Divider()
                        row(filing, mine: mine)
                    }
                } else {
                    Text("Loading reports…").font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
            .task {
                guard filings == nil else { return }
                do {
                    let loaded = try await EpiphanyAPI.shared.fetchCongress()
                    filings = loaded
                    failed = loaded.isEmpty
                } catch {
                    // Leaving the tab cancels the load; the next visit tries again.
                    if !Task.isCancelled { failed = true }
                }
            }
        }
    }

    private func row(_ filing: CongressFiling, mine: Set<String>) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(filing.name).font(.subheadline.weight(.semibold))
                Spacer(minLength: 8)
                Text("\(filing.district) · filed \(day(filing.filedAt))").font(.caption2).foregroundStyle(.secondary)
            }
            ForEach(Array(filing.trades.prefix(Self.shown).enumerated()), id: \.offset) { _, trade in
                HStack(spacing: 4) {
                    Text(trade.verb)
                    Text(trade.ticker)
                        .fontWeight(.semibold)
                        .foregroundStyle(mine.contains(trade.ticker) ? Palette.appleBlue : Color.primary)
                    Text(day(trade.date))
                    Spacer(minLength: 8)
                    Text(trade.amount).monospacedDigit()
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            if filing.trades.isEmpty {
                Text("No stock trades we could read.").font(.caption2).foregroundStyle(.secondary)
            } else if filing.trades.count > Self.shown {
                Text("\(filing.trades.count - Self.shown) more in the report.").font(.caption2).foregroundStyle(.secondary)
            }
            if let url = URL(string: filing.filing) {
                Link("Read the report", destination: url).font(.caption2)
            }
        }
    }

    private func day(_ iso: String) -> String {
        ISO8601DateFormatter.dateOnly(iso)?.formatted(.dateTime.month(.abbreviated).day()) ?? iso
    }
}

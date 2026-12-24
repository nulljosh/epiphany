import Charts
import SwiftUI

/// Value, cost basis and amount invested by day, from the daily snapshots (/api/portfolio/history). Mirrors GainChart.jsx.
enum GainHistory {
    struct Point: Equatable { let date: Date; let market, cost: Double; let invested: Double? }

    private struct Gain: Decodable { let market, cost: Double; let invested: Double? }

    private struct Row: Decodable {
        let date: String
        let gain: Gain?

        enum CodingKeys: String, CodingKey { case date = "snapshot_date", holdings }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            date = try c.decode(String.self, forKey: .date)
            // `holdings` arrives as an object or as JSON text; days saved before cost was recorded have neither.
            if let text = try? c.decode(String.self, forKey: .holdings) {
                gain = try? JSONDecoder().decode(Gain.self, from: Data(text.utf8))
            } else {
                gain = try? c.decode(Gain.self, forKey: .holdings)
            }
        }
    }

    /// Oldest first; the server sends newest first.
    static func points(from data: Data) throws -> [Point] {
        try JSONDecoder().decode([Row].self, from: data).reversed().compactMap { row in
            guard let gain = row.gain, gain.cost > 0,
                  let date = ISO8601DateFormatter.dateOnly(String(row.date.prefix(10))) else { return nil }
            return Point(date: date, market: gain.market, cost: gain.cost, invested: gain.invested)
        }
    }
}

struct GainChartCard: View {
    @State private var points: [GainHistory.Point] = []
    @State private var showValue = true
    @State private var showCost = true
    @State private var showInvested = true

    /// Only linked brokers report deposits, so the third line appears once two days have it.
    private var hasInvested: Bool { points.filter { $0.invested != nil }.count >= 2 }

    /// "$12.3K"; `.notation(.compactName)` on currency needs iOS 18 and macOS 15.
    private static func axisMoney(_ v: Double) -> String {
        let a = abs(v)
        let (n, unit) = a >= 1e9 ? (a / 1e9, "B") : a >= 1e6 ? (a / 1e6, "M") : a >= 1e3 ? (a / 1e3, "K") : (a, "")
        return (v < 0 ? "-$" : "$") + n.formatted(.number.precision(.fractionLength(0...1))) + unit
    }

    var body: some View {
        // A VStack, not a Group: .task never fires on a view with no content.
        VStack(spacing: 0) {
            // One day is not a line.
            if points.count >= 2 { card }
        }
        .task { points = (try? await EpiphanyAPI.shared.fetchGainHistory()) ?? [] }
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Gain").font(.headline)
            HStack(spacing: 6) {
                Toggle("Value", isOn: $showValue).tint(Palette.successGreen)
                Toggle("Cost basis", isOn: $showCost).tint(Color.secondary)
                if hasInvested {
                    Toggle("Amount invested", isOn: $showInvested).tint(Color.blue)
                }
            }
            .toggleStyle(.button)
            .font(.caption.weight(.semibold))
            Chart {
                if showValue {
                    ForEach(points, id: \.date) { p in
                        LineMark(x: .value("Date", p.date), y: .value("CAD", p.market), series: .value("Line", "Value"))
                            .foregroundStyle(Palette.successGreen)
                    }
                }
                if showCost {
                    ForEach(points, id: \.date) { p in
                        LineMark(x: .value("Date", p.date), y: .value("CAD", p.cost), series: .value("Line", "Cost basis"))
                            .foregroundStyle(Color.secondary)
                    }
                }
                if showInvested && hasInvested {
                    ForEach(points, id: \.date) { p in
                        if let invested = p.invested {
                            LineMark(x: .value("Date", p.date), y: .value("CAD", invested), series: .value("Line", "Amount invested"))
                                .foregroundStyle(Color.blue)
                        }
                    }
                }
            }
            .chartYScale(domain: .automatic(includesZero: false))
            .chartYAxis {
                AxisMarks { value in
                    AxisGridLine()
                    AxisValueLabel {
                        if let amount = value.as(Double.self) {
                            Text(Self.axisMoney(amount))
                        }
                    }
                }
            }
            .frame(height: 180)
            .accessibilityLabel(hasInvested ? "Portfolio value, cost basis and amount invested by day" : "Portfolio value and cost basis by day")
            Text("Holdings with a cost basis, in CAD, once a day." + (hasInvested ? " Amount invested is deposits less withdrawals your broker reports." : ""))
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
    }
}

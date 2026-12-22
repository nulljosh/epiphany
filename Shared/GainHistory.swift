import Charts
import SwiftUI

/// One day of value against cost basis, in CAD, from the daily snapshots. Mirrors GainChart.jsx.
struct GainPoint: Equatable, Sendable {
    let date: Date
    let market: Double
    let cost: Double

    /// Rows of /api/portfolio/history (newest first), returned oldest first. Days saved before cost was recorded have no point.
    static func points(from data: Data) throws -> [GainPoint] {
        struct Gain: Decodable { let market: Double; let cost: Double }
        struct Row: Decodable {
            let date: String
            let gain: Gain?

            enum CodingKeys: String, CodingKey { case date = "snapshot_date", holdings }

            init(from decoder: Decoder) throws {
                let container = try decoder.container(keyedBy: CodingKeys.self)
                date = try container.decode(String.self, forKey: .date)
                // The column comes back as an object or as JSON text.
                if let text = try? container.decode(String.self, forKey: .holdings) {
                    gain = try? JSONDecoder().decode(Gain.self, from: Data(text.utf8))
                } else {
                    gain = try? container.decode(Gain.self, forKey: .holdings)
                }
            }
        }
        let day = Date.ISO8601FormatStyle(timeZone: .current).year().month().day()
        return try JSONDecoder().decode([Row].self, from: data).reversed().compactMap { row in
            guard let gain = row.gain, gain.cost > 0, let date = try? day.parse(row.date) else { return nil }
            return GainPoint(date: date, market: gain.market, cost: gain.cost)
        }
    }
}

/// Value and cost basis lines with a toggle each; nothing until there are two days to join.
struct GainChartCard: View {
    @State private var points: [GainPoint] = []
    @State private var showValue = true
    @State private var showCost = true

    var body: some View {
        // A VStack, not a Group: .task never fires on an empty Group.
        VStack(spacing: 0) {
            if points.count >= 2 {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Gain").font(.headline)
                    HStack {
                        Toggle("Value", isOn: $showValue)
                        Toggle("Cost basis", isOn: $showCost)
                    }
                    .toggleStyle(.button)
                    .font(.caption.weight(.semibold))
                    Chart {
                        ForEach(points, id: \.date) { point in
                            if showValue {
                                LineMark(x: .value("Date", point.date), y: .value("CAD", point.market), series: .value("Line", "Value"))
                                    .foregroundStyle(Palette.successGreen)
                            }
                            if showCost {
                                LineMark(x: .value("Date", point.date), y: .value("CAD", point.cost), series: .value("Line", "Cost basis"))
                                    .foregroundStyle(Color.secondary)
                            }
                        }
                    }
                    .chartYScale(domain: .automatic(includesZero: false))
                    .frame(height: 180)
                    Text("Holdings with a cost basis, in CAD, once a day.").font(.caption2).foregroundStyle(.secondary)
                }
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                .padding(.horizontal)
                .padding(.top, 24)
            }
        }
        .task {
            points = (try? await EpiphanyAPI.shared.fetchGainHistory()) ?? []
        }
    }
}

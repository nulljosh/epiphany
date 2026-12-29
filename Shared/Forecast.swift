import SwiftUI
import Charts

/// Where the price could be, from /api/forecast. The server does the math; this only draws it, and says the same
/// things as src/components/ForecastCard.jsx.
struct Forecast: Decodable {
    struct Replay: Decodable { let low, mid, high, odds: Double }
    struct Horizon: Decodable {
        let key, label: String
        let vol: Double
        let source: String
        let odds: Double
        /// Each step from today to the end: 5th, 25th, 50th, 75th and 95th percentile prices.
        let points: [[Double]]
        let replay: Replay?
    }
    let price: Double
    let drift: Double
    let days: Int
    let horizons: [Horizon]
}

/// The card on a stock's page; nothing when there is no forecast for it.
struct ForecastCard: View {
    let symbol: String
    @State private var forecast: Forecast?
    @State private var loading = true

    var body: some View {
        Group {
            if let forecast {
                ForecastFan(forecast: forecast)
            } else if loading {
                ProgressView().accessibilityLabel("Loading forecast")
            }
        }
        .task(id: symbol) {
            forecast = nil
            loading = true
            forecast = try? await EpiphanyAPI.shared.fetchForecast(symbol: symbol)
            loading = false
        }
    }
}

/// A fan from today: the band where 9 in 10 outcomes end, the middle half inside it, and the middle line.
struct ForecastFan: View {
    let forecast: Forecast
    @State private var key = "1y"

    private func percent(_ v: Double) -> String { v.formatted(.percent.precision(.fractionLength(0))) }
    private func money(_ v: Double) -> String { CurrencyFormatter.formatPrice(v) }

    var body: some View {
        if let h = forecast.horizons.first(where: { $0.key == key }), let end = h.points.last, end.count == 5 {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Forecast").font(.headline)
                    Spacer()
                    Picker("Forecast length", selection: $key) {
                        ForEach(forecast.horizons, id: \.key) { Text($0.key.uppercased()).tag($0.key) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .fixedSize()
                }
                chart(h)
                HStack {
                    Text("Today \(money(forecast.price))")
                    Spacer()
                    Text("In \(h.label)")
                }
                .font(.caption2).foregroundStyle(.secondary)
                Text("\(money(end[0])) to \(money(end[4]))").font(.subheadline.weight(.semibold))
                Text("9 in 10 outcomes end there. Middle \(money(end[2])), \(percent(h.odds)) chance it is higher than today.")
                    .font(.caption).foregroundStyle(.secondary)
                if let r = h.replay {
                    Text("Replaying its own past days: \(money(r.low)) to \(money(r.high)), \(percent(r.odds)) higher.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Text("Swings of \(percent(h.vol)) a year, \(h.source == "options" ? "priced by options" : "from its past year"). Assumes stocks average \(percent(forecast.drift)) a year."
                     + (h.replay == nil ? " Only \(forecast.days) days of history, so there is no replay." : "")
                     + " A model, not advice.")
                    .font(.caption2).foregroundStyle(.secondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding()
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal)
        }
    }

    private func chart(_ h: Forecast.Horizon) -> some View {
        let steps = Array(h.points.enumerated())
        let low = h.points.map { $0[0] }.min() ?? 1
        let high = h.points.map { $0[4] }.max() ?? 2
        return Chart {
            ForEach(steps, id: \.offset) { i, p in
                AreaMark(x: .value("Step", i), yStart: .value("Low", p[0]), yEnd: .value("High", p[4]), series: .value("Band", "wide"))
                    .foregroundStyle(Palette.appleBlue.opacity(0.14))
            }
            ForEach(steps, id: \.offset) { i, p in
                AreaMark(x: .value("Step", i), yStart: .value("Low", p[1]), yEnd: .value("High", p[3]), series: .value("Band", "half"))
                    .foregroundStyle(Palette.appleBlue.opacity(0.24))
            }
            ForEach(steps, id: \.offset) { i, p in
                LineMark(x: .value("Step", i), y: .value("Middle", p[2]))
                    .foregroundStyle(Palette.appleBlue)
            }
            RuleMark(y: .value("Today", forecast.price))
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                .foregroundStyle(.secondary)
        }
        // A log scale, so a double and a halving are the same height.
        .chartYScale(domain: low...max(high, low * 1.01), type: .log)
        .chartXScale(domain: 0...max(h.points.count - 1, 1))
        .chartXAxis(.hidden)
        .frame(height: 120)
        .accessibilityLabel("Forecast chart for \(h.label)")
    }
}

#Preview {
    // A made-up stock at 100: a year of widening ranges.
    let points = (0..<25).map { i -> [Double] in
        let t = Double(i) / 24
        return [-1.645, -0.674, 0, 0.674, 1.645].map { 100 * exp((0.08 - 0.08) * t + $0 * 0.4 * t.squareRoot()) }
    }
    return ScrollView {
        ForecastFan(forecast: Forecast(price: 100, drift: 0.08, days: 1254, horizons: [
            .init(key: "1y", label: "1 year", vol: 0.4, source: "options", odds: 0.5, points: points,
                  replay: .init(low: 55, mid: 101, high: 190, odds: 0.51)),
        ]))
    }
}

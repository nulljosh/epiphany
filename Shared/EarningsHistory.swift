import SwiftUI

/// One reported quarter: EPS actual against the estimate, surprise in percent. From /api/earnings-history.
struct EarningsQuarter: Decodable, Equatable {
    let quarter: String
    let actual: Double
    let estimate: Double
    let surprise: Double?

    var beat: Bool { actual >= estimate }
    /// "Beat 6.7%", "Missed 4.5%".
    var verdict: String {
        let word = beat ? "Beat" : "Missed"
        return surprise.map { "\(word) \(String(format: "%.1f", abs($0)))%" } ?? word
    }
}

/// Analysts' mean price target, range, count and consensus. From /api/earnings-history.
struct AnalystTarget: Decodable, Equatable {
    let mean: Double
    let high: Double?
    let low: Double?
    let count: Int
    let consensus: String?

    /// "+14.2%" from today's price.
    func upside(from price: Double) -> Double { price > 0 ? (mean / price - 1) * 100 : 0 }
}

/// Open-market insider buys and sells in the last 90 days. From /api/earnings-history.
struct InsiderActivity: Decodable, Equatable {
    struct Trade: Decodable, Equatable {
        let name: String
        let role: String?
        let side: String
        let shares: Double?
        let value: Double?
        let date: String?
    }
    let buys: Int
    let sells: Int
    let bought: Double
    let sold: Double
    let recent: [Trade]
}

struct InsiderCard: View {
    let activity: InsiderActivity

    /// "$94.6M"; `.notation(.compactName)` on currency needs iOS 18.
    private func money(_ v: Double) -> String {
        let (n, unit) = v >= 1e9 ? (v / 1e9, "B") : v >= 1e6 ? (v / 1e6, "M") : v >= 1e3 ? (v / 1e3, "K") : (v, "")
        return "$" + String(format: unit.isEmpty ? "%.0f" : "%.1f", n) + unit
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Insiders, Last 90 Days").font(.headline)
            (Text("\(activity.buys) \(activity.buys == 1 ? "buy" : "buys")" + (activity.bought > 0 ? " (\(money(activity.bought)))" : "")).foregroundColor(Palette.successGreen)
             + Text(" · ")
             + Text("\(activity.sells) \(activity.sells == 1 ? "sell" : "sells")" + (activity.sold > 0 ? " (\(money(activity.sold)))" : "")).foregroundColor(Palette.dangerRed))
                .font(.subheadline.weight(.semibold))
            ForEach(Array(activity.recent.enumerated()), id: \.offset) { _, t in
                HStack(alignment: .firstTextBaseline) {
                    Text(t.name + (t.role.map { " · \($0)" } ?? "")).lineLimit(1)
                    Spacer(minLength: 8)
                    Text("\(t.side == "buy" ? "Bought" : "Sold") \(t.value.map(money) ?? "\(Int(t.shares ?? 0)) shares")" + (t.date.map { " · \($0)" } ?? ""))
                }
                .font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
        .padding(.horizontal)
    }
}

/// Who owns the stock: institution and insider shares (0 to 1), fund count and the biggest holders. From /api/earnings-history.
struct Ownership: Decodable, Equatable {
    struct Holder: Decodable, Equatable {
        let name: String
        let pct: Double?
        let change: Double?
    }
    let institutions: Double
    let insiders: Double?
    let count: Int?
    let top: [Holder]
}

struct OwnershipCard: View {
    let ownership: Ownership

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Who Owns It").font(.headline)
            Text("Institutions \(ownership.institutions.formatted(.percent.precision(.fractionLength(1))))" + (ownership.insiders.map { " · insiders \($0.formatted(.percent.precision(.fractionLength(1))))" } ?? ""))
                .font(.subheadline.weight(.semibold))
            GeometryReader { g in
                HStack(spacing: 0) {
                    Rectangle().fill(Palette.appleBlue).frame(width: g.size.width * min(ownership.institutions, 1))
                    Rectangle().fill(.orange).frame(width: g.size.width * min(ownership.insiders ?? 0, 1))
                    Spacer(minLength: 0)
                }
            }
            .frame(height: 6)
            .background(Color.secondary.opacity(0.2))
            .clipShape(Capsule())
            .accessibilityHidden(true)
            ForEach(ownership.top, id: \.name) { o in
                HStack(alignment: .firstTextBaseline) {
                    Text(o.name).lineLimit(1)
                    Spacer(minLength: 8)
                    Text(o.pct.map { $0.formatted(.percent.precision(.fractionLength(2))) } ?? "")
                    if let c = o.change {
                        Text(c.formatted(.percent.precision(.fractionLength(1)).sign(strategy: .always()))).foregroundStyle(c >= 0 ? Palette.successGreen : Palette.dangerRed)
                    }
                }
                .font(.caption).foregroundStyle(.secondary)
            }
            if let count = ownership.count {
                Text("\(count.formatted()) institutions in the latest filings. Change is since their last quarter.")
                    .font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
        .padding(.horizontal)
    }
}

/// Consensus and target against today's price; nothing without coverage.
struct AnalystLine: View {
    let target: AnalystTarget
    let price: Double

    var body: some View {
        let up = target.upside(from: price)
        VStack(alignment: .leading, spacing: 4) {
            Text("Analysts").font(.headline)
            (Text((target.consensus.map { $0.capitalized + " · " } ?? "") + "target \(CurrencyFormatter.formatPrice(target.mean))")
             + Text(String(format: " (%+.1f%%)", up)).foregroundColor(up >= 0 ? Palette.successGreen : Palette.dangerRed))
                .font(.subheadline.weight(.semibold))
            Text("\(target.count) analysts" + (target.low.flatMap { lo in target.high.map { ", from \(CurrencyFormatter.formatPrice(lo)) to \(CurrencyFormatter.formatPrice($0))" } } ?? "") + ". Their view, not advice.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
        .padding(.horizontal)
    }
}

/// Market cap and P/E by quarter, with older year ends. From /api/earnings-history.
struct ValuationHistory: Decodable, Equatable {
    struct Point: Decodable, Equatable {
        let date: String
        let value: Double
    }
    /// Both metrics again: the past year by day, or the year ends from before Yahoo's history.
    struct Daily: Decodable, Equatable {
        let marketCap: [Point]
        let pe: [Point]
    }
    let marketCap: [Point]
    let pe: [Point]
    var daily: Daily?
    var older: Daily?

    /// Days back for the ranges under a year. Within a day it's the last two trading days.
    private static let days = ["live": 0, "1m": 0, "1d": 0, "15m": 7, "5d": 7, "1mo": 31, "3mo": 92, "6mo": 183]
    private static let maxDailyBars = 8

    /// Whether the range is under a year, so its bars are days.
    static func isDaily(_ range: String) -> Bool { range == "ytd" || days[range] != nil }

    /// The bars behind a chart tab under the chart's range, at least two, or nil for Price and for a metric with too
    /// little history to draw. Under a year they are days, evenly spaced, up to eight so they fit a phone. From a year up
    /// they are the reported quarters, and past two years one bar a year, the year's latest. Without daily figures, a
    /// range under a year shows the past year's quarters. Same as valuationBars in src/utils/valuation.js.
    func points(for metric: ChartMetric, range: String = "max", now: Date = Date()) -> [Point]? {
        let points: [Point]
        let byDay: [Point]
        switch metric {
        case .price: return nil
        case .marketCap: (points, byDay) = ((older?.marketCap ?? []) + marketCap, daily?.marketCap ?? [])
        case .pe: (points, byDay) = ((older?.pe ?? []) + pe, daily?.pe ?? [])
        }
        guard points.count > 1 else { return nil }
        if Self.isDaily(range), byDay.count > 1 {
            let back = TimeInterval(Self.days[range] ?? 0) * 86400
            let start = now.addingTimeInterval(-back).formatted(.iso8601.year().month().day())
            let from = range == "ytd" ? "\(start.prefix(4))-01-01" : start
            let shown = byDay.filter { $0.date >= from }
            if shown.count < 2 { return Array(byDay.suffix(2)) }
            if shown.count <= Self.maxDailyBars { return shown }
            let step = Double(shown.count - 1) / Double(Self.maxDailyBars - 1)
            return (0..<Self.maxDailyBars).map { shown[Int((Double($0) * step).rounded())] }
        }
        let years = ["2y": 2, "5y": 5, "10y": 10, "max": 10][range] ?? 1
        let from = (Calendar(identifier: .gregorian).date(byAdding: .year, value: -years, to: now) ?? now)
            .formatted(.iso8601.year().month().day())
        let shown = points.filter { $0.date >= from }
        if years > 2 {
            let yearly = shown.indices
                .filter { $0 == shown.count - 1 || shown[$0].date.prefix(4) != shown[$0 + 1].date.prefix(4) }
                .map { shown[$0] }
            if yearly.count > 1 { return yearly }
        }
        return shown.count > 1 ? shown : Array(points.suffix(2))
    }
}

/// The tabs above a stock's chart.
enum ChartMetric: String, CaseIterable {
    case price = "Price"
    case marketCap = "Market Cap"
    case pe = "P/E"
}

/// Price, Market Cap and P/E above the chart; nothing when only the price has history (funds, crypto).
struct ChartMetricTabs: View {
    let history: ValuationHistory?
    @Binding var metric: ChartMetric

    var body: some View {
        let tabs = ChartMetric.allCases.filter { $0 == .price || history?.points(for: $0) != nil }
        if tabs.count > 1 {
            Picker("Chart metric", selection: $metric) {
                ForEach(tabs, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .padding(.horizontal)
        }
    }
}

/// One bar a reported date, in the price chart's place.
struct ValuationChart: View {
    let points: [ValuationHistory.Point]
    let metric: ChartMetric
    let range: String

    var body: some View {
        let top = max(points.map { abs($0.value) }.max() ?? 0.01, 0.01)
        HStack(alignment: .bottom, spacing: 6) {
            ForEach(points, id: \.date) { p in
                VStack(spacing: 4) {
                    RoundedRectangle(cornerRadius: 4).fill(Palette.appleBlue)
                        .frame(maxWidth: 28)
                        .frame(height: 176 * abs(p.value) / top)
                        .frame(height: 176, alignment: .bottom)
                    Text(metric == .pe ? String(format: "%.1f", p.value) : CurrencyFormatter.formatAbbreviated(p.value))
                        .font(.caption2.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
                    // "2026-09-30" -> "2026-09", or "09-30" when the bars are days
                    Text(String(ValuationHistory.isDaily(range) ? p.date.suffix(5) : p.date.prefix(7))).font(.caption2).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7)
                }
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .combine)
            }
        }
        .frame(height: 220)
        .padding(.horizontal)
    }
}

/// Last four quarters as estimate and actual bars on a stock's page; nothing when there's no history (funds, crypto).
struct EarningsHistoryCard: View {
    let symbol: String
    var price: Double = 0
    /// Comes with the same fetch; the page draws it in the chart's Market Cap and P/E tabs.
    @Binding var valuation: ValuationHistory?
    @State private var quarters: [EarningsQuarter] = []
    @State private var analysts: AnalystTarget?
    @State private var insiders: InsiderActivity?
    @State private var ownership: Ownership?

    var body: some View {
        Group {
            if let analysts, price > 0 { AnalystLine(target: analysts, price: price) }
            if let insiders { InsiderCard(activity: insiders) }
            if let ownership { OwnershipCard(ownership: ownership) }
            if !quarters.isEmpty {
                let top = max(quarters.flatMap { [abs($0.actual), abs($0.estimate)] }.max() ?? 0.01, 0.01)
                VStack(alignment: .leading, spacing: 10) {
                    Text("Earnings").font(.headline)
                    HStack(alignment: .bottom, spacing: 8) {
                        ForEach(quarters, id: \.quarter) { q in
                            VStack(spacing: 4) {
                                HStack(alignment: .bottom, spacing: 3) {
                                    RoundedRectangle(cornerRadius: 2).fill(Color.secondary.opacity(0.4))
                                        .frame(width: 10, height: 56 * abs(q.estimate) / top)
                                    RoundedRectangle(cornerRadius: 2).fill(q.beat ? Palette.successGreen : Palette.dangerRed)
                                        .frame(width: 10, height: 56 * abs(q.actual) / top)
                                }
                                .frame(height: 56, alignment: .bottom)
                                Text(q.verdict).font(.caption2.weight(.semibold)).foregroundStyle(q.beat ? Palette.successGreen : Palette.dangerRed)
                                Text(q.quarter).font(.caption2).foregroundStyle(.secondary)
                            }
                            .frame(maxWidth: .infinity)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("\(q.quarter): EPS \(String(format: "%.2f", q.actual)) against \(String(format: "%.2f", q.estimate)), \(q.verdict)")
                        }
                    }
                    Text("EPS: grey is the estimate, colour is what it reported.").font(.caption2).foregroundStyle(.secondary)
                }
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                .padding(.horizontal)
            }
        }
        .task(id: symbol) {
            let h = try? await EpiphanyAPI.shared.fetchEarningsHistory(symbol: symbol)
            quarters = h?.quarters ?? []
            analysts = h?.analysts
            insiders = h?.insiders
            ownership = h?.ownership
            valuation = h?.valuation
        }
    }
}

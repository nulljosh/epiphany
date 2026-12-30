import Charts
import SwiftUI

/// Performance from the daily snapshots. Mirrors src/utils/performance.js: dates are YYYY-MM-DD strings, so they
/// sort and compare as text, and a range that starts before the first snapshot gives nil.
enum Performance {
    struct Point: Equatable { let date: String; let value: Double }
    struct Change: Equatable { let percent: Double; let from, to: String }
    struct Period: Equatable { let label: String; let portfolio, sp500: Double? }
    struct MonthChange: Equatable { let month: String; let percent: Double }
    struct Year: Equatable { let year: Int; let months: [Double?] }
    struct Hits: Equatable {
        let hits, months: Int
        var rate: Double { Double(hits) / Double(months) }
    }

    private struct Row: Decodable {
        let date: String?
        let value: Double?

        enum CodingKeys: String, CodingKey { case date = "snapshot_date", value = "total_value" }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            date = try? c.decode(String.self, forKey: .date)
            // `total_value` can arrive as a number or as text.
            value = (try? c.decode(Double.self, forKey: .value)) ?? (try? c.decode(String.self, forKey: .value)).flatMap(Double.init)
        }
    }

    /// Snapshot rows to points, oldest first, dropping any row without a usable number.
    static func series(from data: Data) throws -> [Point] {
        sorted(try JSONDecoder().decode([Row].self, from: data).compactMap { row -> Point? in
            guard let date = row.date, let value = row.value, value.isFinite else { return nil }
            return Point(date: date, value: value)
        })
    }

    static func sorted(_ points: [Point]) -> [Point] { points.sorted { $0.date < $1.date } }

    /// Change from the last point on or before `from` to the last point on or before `to` (default: the latest).
    static func change(_ series: [Point], from: String, to: String? = nil) -> Change? {
        guard let end = to ?? series.last?.date,
              let start = series.last(where: { $0.date <= from }),
              let last = series.last(where: { $0.date <= end }),
              start.date != last.date, start.value > 0 else { return nil }
        return Change(percent: last.value / start.value - 1, from: start.date, to: last.date)
    }

    /// First day of 1M, 3M and YTD, counted back from `today`. 1M and 3M keep the day of the month, clamped to its end.
    static func rangeStarts(_ today: String) -> [(label: String, from: String)] {
        let parts = today.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return [] }
        let (y, m, d) = (parts[0], parts[1], parts[2])
        func back(_ n: Int) -> String {
            let (year, month) = m > n ? (y, m - n) : (y - 1, m - n + 12)
            let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
            let last = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
            return String(format: "%04d-%02d-%02d", year, month, min(d, last))
        }
        return [("1M", back(1)), ("3M", back(3)), ("YTD", String(format: "%04d-01-01", y))]
    }

    /// 1M, 3M and YTD for the portfolio and the S&P 500, both to `today`.
    static func periods(_ series: [Point], benchmark: [Point], today: String) -> [Period] {
        rangeStarts(today).map { range in
            Period(label: range.label,
                   portfolio: change(series, from: range.from, to: today)?.percent,
                   sp500: change(benchmark, from: range.from, to: today)?.percent)
        }
    }

    /// Month-end to month-end change, oldest first. A month with no snapshot in the month before it has no change.
    static func monthChanges(_ series: [Point]) -> [MonthChange] {
        var ends: [String: Double] = [:]
        for p in series { ends[String(p.date.prefix(7))] = p.value }
        let months = ends.keys.sorted()
        return zip(months, months.dropFirst()).compactMap { before, month -> MonthChange? in
            let parts = month.split(separator: "-").compactMap { Int($0) }
            guard parts.count == 2 else { return nil }
            let expected = parts[1] == 1
                ? String(format: "%04d-12", parts[0] - 1)
                : String(format: "%04d-%02d", parts[0], parts[1] - 1)
            guard before == expected, let prev = ends[before], let cur = ends[month], prev > 0 else { return nil }
            return MonthChange(month: month, percent: cur / prev - 1)
        }
    }

    /// One row per year, newest first, twelve months each (nil where unknown).
    static func monthlyReturns(_ series: [Point]) -> [Year] {
        var grid: [Int: [Double?]] = [:]
        for change in monthChanges(series) {
            let parts = change.month.split(separator: "-").compactMap { Int($0) }
            grid[parts[0], default: Array(repeating: nil, count: 12)][parts[1] - 1] = change.percent
        }
        return grid.keys.sorted(by: >).map { Year(year: $0, months: grid[$0] ?? []) }
    }

    /// Months that were up, or, with a benchmark, that beat its same month. Nil when there are none.
    static func hitRate(_ series: [Point], benchmark: [Point]? = nil) -> Hits? {
        let bench = benchmark.map { Dictionary(uniqueKeysWithValues: monthChanges($0).map { ($0.month, $0.percent) }) }
        let scored = monthChanges(series).filter { bench == nil || bench?[$0.month] != nil }
        guard !scored.isEmpty else { return nil }
        let hits = scored.filter { $0.percent > (bench?[$0.month] ?? 0) }.count
        return Hits(hits: hits, months: scored.count)
    }

    /// "+1.2%", or a dash where there is not enough history yet.
    static func percentText(_ value: Double?) -> String {
        guard let value else { return "-" }
        return String(format: "%@%.1f%%", value > 0 ? "+" : "", value * 100)
    }
}

// The watch uses the sums above with its own small-screen view, watchos/Views/PerformanceView.swift.
#if !os(watchOS)
/// Net worth, returns against the S&P 500, a custom range, a monthly grid and hit rate. Mirrors PerformancePanel.jsx.
struct PerformanceCard: View {
    @State private var series: [Performance.Point] = []
    @State private var bench: [Performance.Point] = []
    @State private var pickedStart: Date?
    @State private var pickedEnd: Date?

    private static let monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    var body: some View {
        // A VStack, not a Group: .task never fires on a view with no content.
        VStack(spacing: 0) {
            // One saved day is not a line.
            if series.count >= 2 { card }
        }
        .task { await load() }
    }

    private func load() async {
        series = (try? await EpiphanyAPI.shared.fetchNetWorthHistory()) ?? []
        #if DEBUG
        // UI tests: the demo account has no saved days, so give it a sample line.
        if CommandLine.arguments.contains("UITEST_DEMO") {
            series = (0..<120).map { day in
                Performance.Point(date: String(Date(timeIntervalSinceNow: Double(day - 119) * 86_400).ISO8601Format().prefix(10)),
                                  value: 40_000 + Double(day) * 90 + sin(Double(day) / 7) * 900)
            }
        }
        #endif
        let history = (try? await EpiphanyAPI.shared.fetchPriceHistory(symbol: "Us500", range: "2y"))?.history ?? []
        bench = Performance.sorted(history.map { Performance.Point(date: $0.date, value: $0.close) })
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Net worth").font(.headline)
            netWorthChart
            Text("Return against the S&P 500").font(.subheadline.weight(.semibold)).padding(.top, 8)
            periodTable
            Text("Custom range").font(.subheadline.weight(.semibold)).padding(.top, 8)
            customRange
            monthGrid
            hitRates
            Text("Based on your saved daily snapshots. Money you add or take out counts as a change too. "
                 + "A month counts from its last saved day, so gaps leave months blank.")
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
    }

    private var netWorthChart: some View {
        Chart {
            ForEach(series, id: \.date) { p in
                if let date = ISO8601DateFormatter.dateOnly(String(p.date.prefix(10))) {
                    LineMark(x: .value("Date", date), y: .value("CAD", p.value))
                        .foregroundStyle(Palette.successGreen)
                }
            }
        }
        .chartYScale(domain: .automatic(includesZero: false))
        .chartYAxis {
            AxisMarks { value in
                AxisGridLine()
                AxisValueLabel {
                    if let amount = value.as(Double.self) {
                        Text(GainChartCard.axisMoney(amount))
                    }
                }
            }
        }
        .frame(height: 180)
        .accessibilityLabel("Net worth by day")
    }

    private var periodTable: some View {
        Grid(alignment: .trailing, verticalSpacing: 6) {
            GridRow {
                Color.clear.gridCellUnsizedAxes([.horizontal, .vertical])
                Text("You")
                Text("S&P 500")
            }
            .foregroundStyle(.secondary)
            ForEach(Performance.periods(series, benchmark: bench, today: series.last?.date ?? ""), id: \.label) { period in
                GridRow {
                    Text(period.label).frame(maxWidth: .infinity, alignment: .leading)
                    percent(period.portfolio)
                    percent(period.sp500)
                }
            }
        }
        .font(.caption.monospacedDigit())
    }

    @ViewBuilder private var customRange: some View {
        if let first = series.first.flatMap({ ISO8601DateFormatter.dateOnly(String($0.date.prefix(10))) }),
           let latest = series.last.flatMap({ ISO8601DateFormatter.dateOnly(String($0.date.prefix(10))) }),
           first <= latest {
            // The range covers the saved history unless the user picks other dates.
            let start = pickedStart ?? first
            let end = pickedEnd ?? latest
            DatePicker("Start date", selection: Binding(get: { start }, set: { pickedStart = $0 }),
                       in: first...latest, displayedComponents: .date)
                .font(.caption)
            DatePicker("End date", selection: Binding(get: { end }, set: { pickedEnd = $0 }),
                       in: first...latest, displayedComponents: .date)
                .font(.caption)
            let from = Self.day(start)
            let to = Self.day(end)
            if from < to {
                let you = Performance.change(series, from: from, to: to)?.percent
                let market = Performance.change(bench, from: from, to: to)?.percent
                Text("You \(Performance.percentText(you)), S&P 500 \(Performance.percentText(market))")
                    .font(.caption.monospacedDigit())
            } else {
                Text("The start date must be before the end date.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder private var monthGrid: some View {
        let years = Performance.monthlyReturns(series)
        if !years.isEmpty {
            Text("Monthly returns").font(.subheadline.weight(.semibold)).padding(.top, 8)
            ScrollView(.horizontal, showsIndicators: false) {
                Grid(alignment: .trailing, horizontalSpacing: 8, verticalSpacing: 6) {
                    GridRow {
                        Color.clear.gridCellUnsizedAxes([.horizontal, .vertical])
                        ForEach(Self.monthNames, id: \.self) { Text($0) }
                    }
                    .foregroundStyle(.secondary)
                    ForEach(years, id: \.year) { row in
                        GridRow {
                            Text(String(row.year))
                            ForEach(0..<12, id: \.self) { i in
                                if let value = row.months[i] {
                                    percent(value)
                                } else {
                                    Text("")
                                }
                            }
                        }
                    }
                }
                .font(.caption2.monospacedDigit())
            }
        }
    }

    @ViewBuilder private var hitRates: some View {
        let up = Performance.hitRate(series)
        let beat = bench.isEmpty ? nil : Performance.hitRate(series, benchmark: bench)
        if up != nil || beat != nil {
            Text("Hit rate").font(.subheadline.weight(.semibold)).padding(.top, 8)
            if let up {
                Text("Up months: \(up.hits) of \(up.months) (\(Int((up.rate * 100).rounded()))%)")
                    .font(.caption)
            }
            if let beat {
                Text("Months that beat the S&P 500: \(beat.hits) of \(beat.months) (\(Int((beat.rate * 100).rounded()))%)")
                    .font(.caption)
            }
        }
    }

    private func percent(_ value: Double?) -> some View {
        Text(Performance.percentText(value))
            .foregroundStyle(value.map { $0 >= 0 ? Palette.successGreen : Palette.dangerRed } ?? Color.secondary)
    }

    /// The picked day back to "2026-10-03", in the same time zone `dateOnly` reads it in.
    private static func day(_ date: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withFullDate]
        f.timeZone = .current
        return f.string(from: date)
    }
}
#endif

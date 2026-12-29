import SwiftUI
import Charts

struct StockDetailView: View {
    @Environment(AppState.self) private var appState
    let stock: Stock

    enum ChartType: String, CaseIterable {
        case heikinAshi = "Heikin Ashi"
        case candles = "Candles"
        case hollowCandles = "Hollow"
        case bars = "Bars"
        case line = "Line"
        case stepLine = "Step"
        case area = "Area"
        case baseline = "Baseline"
        case columns = "Columns"
    }

    @State private var selectedRange = "live"  // opens on Live, like the web (2026-11-20)
    @State private var chartType: ChartType = .heikinAshi
    @State private var metric: ChartMetric = .price
    @State private var valuation: ValuationHistory?
    @State private var isLoading = true
    @State private var error: String?
    @State private var priceHistory: [PriceHistory.DataPoint] = []
    @State private var relatedNews: [NewsArticle] = []
    @State private var lastSeen: Date? // when this stock was last opened, nil the first time
    @State private var newsError = false
    @State private var scrubPrice: (date: Date, price: Double)?
    @State private var tallChart = false

    private let ranges = ["live", "1d", "5d", "1mo", "3mo", "1y", "5y", "max"]

    private var isWatchlisted: Bool {
        appState.isInWatchlist(stock.symbol)
    }

    /// Pick 1Y and the header change is over the year, not today, same as the web.
    private var shownChange: (amount: Double, percent: Double, words: String) {
        let today = (amount: stock.change, percent: stock.changePercent, words: "today")
        guard !isLoading, error == nil else { return today }
        return LivePrice.rangeChange(price: stock.price, history: priceHistory, range: selectedRange) ?? today
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                VStack(spacing: 4) {
                    if stock.name != stock.symbol {
                        Text(stock.name)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    let displayPrice = scrubPrice?.price ?? stock.price
                    Text(CurrencyFormatter.formatPrice(displayPrice))
                        .font(.system(size: 44, weight: .semibold).monospacedDigit())
                        .contentTransition(.numericText())
                    if let scrub = scrubPrice {
                        Text(scrub.date.formatted(.dateTime.month(.abbreviated).day().year()))
                            .font(.title3.weight(.medium).monospacedDigit())
                            .foregroundStyle(.secondary)
                    } else {
                        let shown = shownChange
                        HStack(spacing: 6) {
                            Text(String(format: "%@%.2f", shown.amount >= 0 ? "+" : "", shown.amount))
                            Text(String(format: "(%.2f%%)", shown.percent))
                            Text(shown.words).foregroundStyle(Color.secondary)
                        }
                        .font(.title3.weight(.medium).monospacedDigit())
                        .foregroundStyle(shown.amount >= 0 ? Palette.successGreen : Palette.dangerRed)
                        MarketSessionLine(symbol: stock.symbol)
                    }
                    if let sig = Indicators.signal(closes: priceHistory.map(\.close)) {
                        Text(sig.rawValue.uppercased())
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 3)
                            .background(signalColor(sig).opacity(0.18), in: Capsule())
                            .foregroundStyle(signalColor(sig))
                    }
                    newStories
                }
                .padding(.top, 8)

                PositionCard(stock: stock)

                ChartMetricTabs(history: valuation, metric: $metric)

                if let valuationPoints {
                    ValuationChart(points: valuationPoints, metric: metric, range: selectedRange)
                } else if isLoading {
                    ProgressView()
                        .frame(height: 220)
                } else if let error {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(height: 220)
                } else if priceHistory.count >= 2 {
                    chartView
                    let closes = priceHistory.compactMap { p in p.parsedDate.map { ($0, p.close) } }
                    if closes.count > 30 { OscillatorPane(prices: closes).padding(.horizontal) }
                } else {
                    VStack(spacing: 8) {
                        Text(priceHistory.isEmpty ? "No chart data available" : "Not enough data for intraday chart")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        if priceHistory.count == 1 {
                            Text(CurrencyFormatter.formatPrice(priceHistory[0].close))
                                .font(.title2.weight(.semibold))
                        }
                    }
                    .frame(height: 220)
                }

                priceControls

                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                    ForEach(KeyStats.rows(stock), id: \.label) { row in
                        statCell(row.label, value: row.value)
                    }
                }
                .padding()
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                .padding(.horizontal)

                ValuationLine(stock: stock)

                EarningsHistoryCard(symbol: stock.symbol, price: stock.price, valuation: $valuation)

                ForecastCard(symbol: stock.symbol)

                VStack(alignment: .leading, spacing: 12) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("Related News").font(.headline)
                        newStories
                    }
                    .padding(.horizontal)

                    if newsError {
                        Text("News unavailable")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .padding(.horizontal)
                    } else if relatedNews.isEmpty {
                        Text("No related news")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .padding(.horizontal)
                    } else {
                        ForEach(relatedNews.prefix(5)) { article in
                            if let url = URL(string: article.url) {
                                Link(destination: url) {
                                    compactNewsRow(article)
                                }
                            } else {
                                compactNewsRow(article)
                            }
                        }
                    }
                }
                .padding(.top, 8)

                Spacer()
            }
        }
        .navigationTitle(stock.name == stock.symbol ? stock.symbol : stock.name)
        .toolbar {
            if appState.isLoggedIn {
                ToolbarItem(placement: .automatic) {
                    Button {
                        Task {
                            if isWatchlisted {
                                await appState.removeWatchlistSymbol(stock.symbol)
                            } else {
                                await appState.addWatchlistSymbol(stock.symbol)
                            }
                        }
                    } label: {
                        Image(systemName: isWatchlisted ? "star.fill" : "star")
                            .foregroundStyle(isWatchlisted ? Palette.warningAmberAlt : .secondary)
                    }
                }
            }
        }
        // Live: the quote every 5 seconds, folded into the last minute's bar while the range is on.
        .task(id: selectedRange) {
            guard selectedRange == "live" else { return }
            await LivePrice.poll(stock.symbol, every: .seconds(5)) { priceHistory = LivePrice.fold($0, into: priceHistory) }
        }
        .task(id: selectedRange) {
            await loadHistory()
        }
        .task {
            await loadRelatedNews()
        }
    }

    /// The range picker for every tab, and the price chart's size and type controls.
    @ViewBuilder
    private var priceControls: some View {
        HStack(spacing: 12) {
            Picker("Range", selection: $selectedRange) {
                ForEach(ranges, id: \.self) { range in
                    Text(LivePrice.rangeLabel(range)).tag(range)
                }
            }
            .pickerStyle(.segmented)
            if valuationPoints == nil { ChartSizeButton(tall: $tallChart) }
        }
        .padding(.horizontal)

        if valuationPoints == nil {
            ScrollView(.horizontal, showsIndicators: true) {
                HStack(spacing: 6) {
                    ForEach(ChartType.allCases, id: \.self) { type in
                        Button {
                            chartType = type
                        } label: {
                            Text(type.rawValue)
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(
                                    chartType == type
                                        ? Palette.appleBlue.opacity(0.2)
                                        : Color.clear,
                                    in: Capsule()
                                )
                                .overlay(
                                    Capsule().stroke(
                                        chartType == type ? Palette.appleBlue : .secondary.opacity(0.3),
                                        lineWidth: 1
                                    )
                                )
                                .foregroundStyle(chartType == type ? Palette.appleBlue : .secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal)
            }
        }
    }

    /// The bars to draw instead of the price, on the Market Cap and P/E tabs.
    private var valuationPoints: [ValuationHistory.Point]? { valuation?.points(for: metric, range: selectedRange) }

    private struct OHLCPoint: Identifiable {
        let id: Int
        let date: Date
        let open: Double
        let high: Double
        let low: Double
        let close: Double
        var isUp: Bool { close >= open }
    }

    private var ohlcPoints: [OHLCPoint] {
        priceHistory.enumerated().compactMap { i, point -> OHLCPoint? in
            guard let date = point.parsedDate,
                  let o = point.open, let h = point.high, let l = point.low else { return nil }
            return OHLCPoint(id: i, date: date, open: o, high: h, low: l, close: point.close)
        }
    }

    private var heikinAshiPoints: [OHLCPoint] {
        let raw = ohlcPoints
        guard !raw.isEmpty else { return [] }
        var ha: [OHLCPoint] = []
        for (i, d) in raw.enumerated() {
            let haClose = (d.open + d.high + d.low + d.close) / 4
            let haOpen = i == 0 ? (d.open + d.close) / 2 : (ha[i - 1].open + ha[i - 1].close) / 2
            let haHigh = max(d.high, haOpen, haClose)
            let haLow = min(d.low, haOpen, haClose)
            ha.append(OHLCPoint(id: i, date: d.date, open: haOpen, high: haHigh, low: haLow, close: haClose))
        }
        return ha
    }

    /// Every price the y-axis has to fit, for whichever chart type is showing.
    private static func priceRange(chartType: ChartType,
                                   candles: [OHLCPoint],
                                   points: [(Date, Double)]) -> [Double] {
        switch chartType {
        case .heikinAshi, .candles, .hollowCandles, .bars:
            var out: [Double] = []
            out.reserveCapacity(candles.count * 2)
            for c in candles {
                out.append(c.high)
                out.append(c.low)
            }
            return out
        default:
            return points.map { $0.1 }
        }
    }


    // ponytail: split out of chartView so the type-checker finishes; each case is small on its own.
    @ChartContentBuilder
    private func priceMarks(candleData: [OHLCPoint], points: [(Date, Double)]) -> some ChartContent {
        switch chartType {
        case .heikinAshi, .candles:
            ForEach(candleData) { c in
                RuleMark(
                    x: .value("Date", c.date),
                    yStart: .value("Low", c.low),
                    yEnd: .value("High", c.high)
                )
                .foregroundStyle(c.isUp ? Palette.successGreen : Palette.dangerRed)
                .lineStyle(StrokeStyle(lineWidth: 1))
                RectangleMark(
                    x: .value("Date", c.date),
                    yStart: .value("Open", c.open),
                    yEnd: .value("Close", c.close),
                    width: 4
                )
                .foregroundStyle(c.isUp ? Palette.successGreen : Palette.dangerRed)
            }
        case .hollowCandles:
            ForEach(candleData) { c in
                RuleMark(
                    x: .value("Date", c.date),
                    yStart: .value("Low", c.low),
                    yEnd: .value("High", c.high)
                )
                .foregroundStyle(c.isUp ? Palette.successGreen : Palette.dangerRed)
                .lineStyle(StrokeStyle(lineWidth: 1))
                RectangleMark(
                    x: .value("Date", c.date),
                    yStart: .value("Open", c.open),
                    yEnd: .value("Close", c.close),
                    width: 4
                )
                .foregroundStyle(c.isUp ? Palette.successGreen.opacity(0.15) : Palette.dangerRed)
            }
        case .bars:
            ForEach(candleData) { c in
                RuleMark(
                    x: .value("Date", c.date),
                    yStart: .value("Low", c.low),
                    yEnd: .value("High", c.high)
                )
                .foregroundStyle(c.isUp ? Palette.successGreen : Palette.dangerRed)
                .lineStyle(StrokeStyle(lineWidth: 1.5))
            }
        case .line:
            ForEach(points, id: \.0) { date, close in
                LineMark(x: .value("Date", date), y: .value("Price", close))
                    .foregroundStyle(Palette.successGreen)
            }
        case .stepLine:
            ForEach(points, id: \.0) { date, close in
                LineMark(x: .value("Date", date), y: .value("Price", close))
                    .foregroundStyle(Palette.successGreen)
                    .interpolationMethod(.stepCenter)
            }
        case .area:
            ForEach(points, id: \.0) { date, close in
                AreaMark(x: .value("Date", date), y: .value("Price", close))
                    .foregroundStyle(
                        .linearGradient(
                            colors: [Palette.successGreen.opacity(0.3), .clear],
                            startPoint: .top, endPoint: .bottom
                        )
                    )
                LineMark(x: .value("Date", date), y: .value("Price", close))
                    .foregroundStyle(Palette.successGreen)
            }
        case .baseline:
            let basePrice = points.first?.1 ?? 0
            ForEach(points, id: \.0) { date, close in
                AreaMark(x: .value("Date", date), y: .value("Price", close))
                    .foregroundStyle(
                        .linearGradient(
                            colors: [
                                close >= basePrice ? Palette.successGreen.opacity(0.3) : Palette.dangerRed.opacity(0.3),
                                .clear
                            ],
                            startPoint: close >= basePrice ? .top : .bottom,
                            endPoint: close >= basePrice ? .bottom : .top
                        )
                    )
                LineMark(x: .value("Date", date), y: .value("Price", close))
                    .foregroundStyle(close >= basePrice ? Palette.successGreen : Palette.dangerRed)
            }
            RuleMark(y: .value("Baseline", basePrice))
                .foregroundStyle(.secondary.opacity(0.4))
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
        case .columns:
            ForEach(Array(points.enumerated()), id: \.offset) { i, item in
                let prev = i > 0 ? points[i - 1].1 : item.1
                BarMark(x: .value("Date", item.0), y: .value("Price", item.1))
                    .foregroundStyle(item.1 >= prev ? Palette.successGreen : Palette.dangerRed)
            }
        }

    }

    @ChartContentBuilder
    private func prevCloseMark() -> some ChartContent {
        if let pc = prevCloseLine {
            RuleMark(y: .value("Previous close", pc))
                .foregroundStyle(.secondary.opacity(0.6))
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [1, 3]))
                .annotation(position: .top, alignment: .leading, spacing: 2) {
                    Text("Prev close").font(.caption2).foregroundStyle(.secondary)
                }
        }
    }

    /// Yesterday's close, drawn as a dotted line on the intraday ranges.
    private var prevCloseLine: Double? {
        let p = stock.prevClose
        return ["live", "1m", "1d"].contains(selectedRange) && p > 0 ? p : nil
    }

    @ViewBuilder
    private var chartView: some View {
        let points = priceHistory.compactMap { point -> (Date, Double)? in
            guard let date = point.parsedDate else { return nil }
            return (date, point.close)
        }
        let candleData: [OHLCPoint] = {
            switch chartType {
            case .heikinAshi: return heikinAshiPoints
            case .candles, .hollowCandles, .bars: return ohlcPoints
            default: return []
            }
        }()
        // ponytail: the y-scale maths used to sit inline here, which is what pushed this
        // @ViewBuilder past the type-checker's budget. Plain functions type-check on their own.
        let allPrices = Self.priceRange(chartType: chartType, candles: candleData, points: points) + [prevCloseLine].compactMap { $0 }
        let minPrice = allPrices.min() ?? 0
        let maxPrice = allPrices.max() ?? 0
        let padding = (maxPrice - minPrice) * 0.1

        Chart {
            priceMarks(candleData: candleData, points: points)
            prevCloseMark()
            if let scrubPrice {
                RuleMark(x: .value("Date", scrubPrice.date))
                    .foregroundStyle(.secondary.opacity(0.5))
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
                PointMark(x: .value("Date", scrubPrice.date), y: .value("Price", scrubPrice.price))
                    .foregroundStyle(Palette.appleBlue)
                    .symbolSize(50)
            }
        }
        .chartLegend(.hidden)
        .chartYScale(domain: (minPrice - padding)...(maxPrice + padding))
        .modifier(IntradayXScaleModifier(selectedRange: selectedRange, firstDate: points.first?.0, lastDate: points.last?.0))
        .chartXAxis {
            AxisMarks(values: .automatic(desiredCount: 5)) {
                AxisValueLabel(format: xAxisFormat)
                    .foregroundStyle(Color.secondary)
            }
        }
        .chartYAxis {
            AxisMarks(position: .trailing, values: .automatic(desiredCount: 4)) {
                AxisValueLabel()
                    .foregroundStyle(Color.secondary)
            }
        }
        .chartOverlay { proxy in
            GeometryReader { geo in
                Rectangle().fill(.clear).contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { value in
                                let x = value.location.x - geo[proxy.plotFrame!].origin.x
                                guard let date: Date = proxy.value(atX: x) else { return }
                                if let closest = points.min(by: { abs($0.0.timeIntervalSince(date)) < abs($1.0.timeIntervalSince(date)) }) {
                                    scrubPrice = (date: closest.0, price: closest.1)
                                }
                            }
                            .onEnded { _ in
                                scrubPrice = nil
                            }
                    )
            }
        }
        .frame(height: tallChart ? 520 : 220)
        .clipped()
        .padding(.horizontal)
    }

    private var xAxisFormat: Date.FormatStyle {
        switch selectedRange {
        case "live", "1d":
            return .dateTime.hour().minute()
        case "5d":
            return .dateTime.weekday(.abbreviated).hour()
        case "1mo":
            return .dateTime.month(.abbreviated).day()
        case "5y", "max":
            return .dateTime.year()
        default:
            return .dateTime.month(.abbreviated)
        }
    }

    private func signalColor(_ s: Indicators.TradeSignal) -> Color {
        switch s {
        case .buy: return .green
        case .sell: return .red
        case .hold: return .gray
        }
    }

    private func loadHistory() async {
        isLoading = true
        error = nil
        do {
            let result = try await EpiphanyAPI.shared.fetchPriceHistory(symbol: stock.symbol, range: selectedRange)
            guard !Task.isCancelled else { return }
            priceHistory = result.history
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            self.error = error.localizedDescription
        }
        isLoading = false
    }

    private func statCell(_ label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
            Text(value)
                .font(.caption.weight(.medium))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// "3 new stories since you last looked", or nothing.
    @ViewBuilder private var newStories: some View {
        let fresh = StockSeen.fresh(relatedNews, since: lastSeen).count
        if fresh > 0 {
            Text("\(StockSeen.label(fresh)) since you last looked")
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color.accentColor)
        }
    }

    private func compactNewsRow(_ article: NewsArticle) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(article.title)
                .font(.subheadline.weight(.medium))
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .foregroundStyle(Color.primary) // a bare .primary takes the link's blue
            HStack(spacing: 6) {
                Text(article.source)
                    .font(.caption)
                    .foregroundStyle(Color.secondary)
                if !article.publishedRelative.isEmpty {
                    Text(article.publishedRelative)
                        .font(.caption)
                        .foregroundStyle(Color.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal)
        .padding(.vertical, 4)
    }

    private func loadRelatedNews() async {
        newsError = false
        if lastSeen == nil { lastSeen = StockSeen.visit(stock.symbol) }
        do {
            relatedNews = try await EpiphanyAPI.shared.fetchStockNews(query: stock.symbol)
        } catch {
            relatedNews = []
            newsError = true
        }
    }
}

private struct IntradayXScaleModifier: ViewModifier {
    let selectedRange: String
    let firstDate: Date?
    var lastDate: Date? = nil

    private static let easternCalendar: Calendar = {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "America/New_York")!
        return cal
    }()

    func body(content: Content) -> some View {
        if ["live", "1d"].contains(selectedRange), let first = firstDate {
            let cal = Self.easternCalendar
            let marketOpen = cal.date(bySettingHour: 9, minute: 30, second: 0, of: first) ?? first
            let marketClose = cal.date(bySettingHour: 16, minute: 0, second: 0, of: first) ?? first
            // Fill the width like TradingView: end a little past the last bar, not at 4pm, so a morning
            // chart isn't squeezed into the left half. At least an hour wide so the open isn't a vertical line.
            let end = lastDate.map { last in
                let span = max(last.timeIntervalSince(marketOpen), 3600)
                return min(marketClose, marketOpen.addingTimeInterval(span * 1.05))
            } ?? marketClose
            content.chartXScale(domain: marketOpen...max(end, marketOpen.addingTimeInterval(3600)))
        } else {
            content
        }
    }
}

/// Grows the chart to fill the detail pane and back. The Mac version of a full-screen chart.
struct ChartSizeButton: View {
    @Binding var tall: Bool

    var body: some View {
        Button {
            withAnimation(.snappy) { tall.toggle() }
        } label: {
            Image(systemName: tall ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
        }
        .buttonStyle(.borderless)
        .keyboardShortcut("f", modifiers: [.command, .shift])
        .help(tall ? "Smaller chart" : "Bigger chart")
        .accessibilityLabel(tall ? "Smaller chart" : "Bigger chart")
    }
}

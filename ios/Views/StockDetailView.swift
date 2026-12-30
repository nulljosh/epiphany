import SwiftUI
import Charts
import EventKit

struct StockDetailView: View {
    @Environment(AppState.self) private var appState
    let stock: Stock
    // Paged container (StockDetailPageView) renders one shared star; standalone
    // pushes keep their own. Two pages rendering toolbars mid-swipe = two stars.
    var showsWatchlistToolbar = true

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
    @State private var earningsAdded = false
    @State private var chartType: ChartType = .heikinAshi
    @State private var metric: ChartMetric = .price
    @State private var valuation: ValuationHistory?
    @State private var isLoading = true
    @State private var error: String?
    @State private var priceHistory: [PriceHistory.DataPoint] = []
    @State private var relatedNews: [NewsArticle] = []
    @State private var lastSeen: Date? // when this stock was last opened, nil the first time
    @State private var newsError = false
    @State private var isLoadingNews = true
    @State private var scrubPrice: (date: Date, price: Double)?
    @State private var selectedNewsURL: URL?
    @State private var showNewsDrawer = false
    @State private var showSMA = true
    @State private var showEMA = true
    @State private var smaPeriod = 20
    @State private var emaPeriod = 50
    @State private var showIndicatorConfig = false
    @State private var fullChart = false
    @State private var liveStock: Stock?
    @State private var showTradeSheet = false
    @State private var tradeSide = "buy"
    @State private var tradeQty = ""
    @State private var tradeLoading = false
    @State private var tradeError: String?

    private let ranges = ["live", "1m", "15m", "1d", "5d", "1mo", "3mo", "1y", "5y", "max"]

    private var isWatchlisted: Bool {
        appState.isInWatchlist(stock.symbol)
    }

    private var changeColor: Color {
        (liveStock ?? stock).change >= 0 ? Palette.successGreen : Palette.dangerRed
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
                    let displayPrice = scrubPrice?.price ?? (liveStock ?? stock).price
                    Text(CurrencyFormatter.formatPrice(displayPrice))
                        .font(.system(size: 44, weight: .semibold).monospacedDigit())
                        .contentTransition(.numericText())
                    if let scrub = scrubPrice {
                        Text(scrub.date.formatted(.dateTime.month(.abbreviated).day().year()))
                            .font(.callout.weight(.medium))
                            .foregroundStyle(.secondary)
                    } else {
                        HStack(spacing: 6) {
                            Text(String(format: "%@%.2f", (liveStock ?? stock).change >= 0 ? "+" : "", (liveStock ?? stock).change))
                            Text(String(format: "(%.2f%%)", (liveStock ?? stock).changePercent))
                        }
                        .font(.callout.weight(.medium))
                        .foregroundStyle(changeColor)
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
                }
                .padding(.top, 8)

                PositionCard(stock: liveStock ?? stock)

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
                    chartView()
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
                    ForEach(KeyStats.rows(liveStock ?? stock), id: \.label) { row in
                        statCell(row.label, value: row.value)
                    }
                }
                .padding()
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                .padding(.horizontal)

                ValuationLine(stock: liveStock ?? stock)

                EarningsHistoryCard(symbol: (liveStock ?? stock).symbol, price: (liveStock ?? stock).price, valuation: $valuation)

                ForecastCard(symbol: (liveStock ?? stock).symbol)

                if (liveStock ?? stock).earningsSoon, let ts = (liveStock ?? stock).nextEarnings {
                    Button {
                        addEarningsToCalendar(ts)
                    } label: {
                        Label(earningsAdded ? "Added to Calendar" : "Add earnings to Calendar",
                              systemImage: earningsAdded ? "checkmark" : "calendar.badge.plus")
                    }
                    .disabled(earningsAdded)
                    .padding(.horizontal)
                }

                // Trade temporarily disabled, crashed on tap; web side already disabled pending SnapTrade sync fix
                Text("Trading is temporarily disabled, back soon")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal)
                    .padding(.vertical, 8)

                Spacer()
            }
        }
        .safeAreaInset(edge: .bottom) {
            if isLoadingNews || !relatedNews.isEmpty {
                Button {
                    showNewsDrawer = true
                } label: {
                    VStack(spacing: 4) {
                        Capsule()
                            .fill(.tertiary)
                            .frame(width: 36, height: 4)
                        HStack {
                            Text("Latest News")
                                .font(.subheadline.weight(.semibold))
                            Spacer()
                            if isLoadingNews {
                                ProgressView()
                                    .controlSize(.small)
                            } else {
                                let fresh = StockSeen.fresh(relatedNews, since: lastSeen).count
                                Text(fresh > 0 ? "\(StockSeen.label(fresh)) since you last looked" : "\(relatedNews.count)")
                                    .font(.caption.weight(fresh > 0 ? .semibold : .regular))
                                    .foregroundStyle(fresh > 0 ? Color.accentColor : .secondary)
                                Image(systemName: "chevron.up")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .padding(.horizontal)
                        .padding(.bottom, 10)
                    }
                    .padding(.top, 6)
                    .background(.bar) // opaque bar: a thin material let the stats grid print through "Latest News"
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(isLoadingNews)
                .gesture(DragGesture(minimumDistance: 10).onEnded { value in
                    if !isLoadingNews && value.translation.height < 0 { showNewsDrawer = true }
                })
            }
        }
        .fullScreenCover(isPresented: $fullChart) { fullChartView }
        .sheet(isPresented: $showNewsDrawer) {
            NavigationStack {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        ForEach(relatedNews) { article in
                            if let url = URL(string: article.url) {
                                Button {
                                    selectedNewsURL = url
                                } label: {
                                    CompactNewsRow(article: article)
                                }
                                // Default style tinted headlines blue and centred them.
                                .buttonStyle(.plain)
                            } else {
                                CompactNewsRow(article: article)
                            }
                        }
                    }
                    .padding(.top, 12)
                }
                .navigationTitle("News")
                .navigationBarTitleDisplayMode(.inline)
            }
            // Articles open from inside the drawer, so the reader is presented by the drawer, not over it.
            .sheet(item: $selectedNewsURL) { url in
                ArticleReaderView(url: url)
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $showTradeSheet) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text(tradeSide == "buy" ? "Buy" : "Sell")
                        .font(.headline.weight(.semibold))
                    Spacer()
                    Button(action: { showTradeSheet = false }) {
                        Image(systemName: "xmark.circle.fill").accessibilityLabel("Clear")
                            .font(.title3)
                            .foregroundStyle(.secondary)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Close")
                }

                HStack {
                    Text("Symbol")
                        .font(.caption.weight(.semibold))
                    Spacer()
                    Text(stock.symbol)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                VStack(alignment: .leading, spacing: 4) {
                    Text("Quantity")
                        .font(.caption.weight(.semibold))
                    TextField("Qty", text: $tradeQty)
                        .textFieldStyle(.roundedBorder)
                        .font(.caption)
                        .keyboardType(.decimalPad)
                }

                if let err = tradeError {
                    Text(err)
                        .font(.caption)
                        .foregroundStyle(.red)
                        .lineLimit(3)
                }

                Button(action: {
                    guard let qty = Double(tradeQty), qty > 0 else {
                        tradeError = "Invalid quantity"
                        return
                    }
                    Task {
                        tradeLoading = true
                        tradeError = nil
                        do {
                            let accountId = appState.financeData?.accounts.first?.id ?? ""
                            try await EpiphanyAPI.shared.placeManualTrade(
                                accountId: accountId,
                                symbol: stock.symbol,
                                side: tradeSide,
                                qty: qty
                            )
                            showTradeSheet = false
                            tradeQty = ""
                            Haptics.impact(.medium)
                            Haptics.notification(.success)
                        } catch {
                            tradeError = error.localizedDescription
                            Haptics.notification(.error)
                        }
                        tradeLoading = false
                    }
                }) {
                    HStack {
                        Spacer()
                        Text(tradeLoading ? "..." : (tradeSide == "buy" ? "Buy" : "Sell"))
                            .font(.callout.weight(.semibold))
                        Spacer()
                    }
                    .foregroundStyle(.white)
                    .padding(.vertical, 10)
                    .background(tradeSide == "buy" ? .green : .red, in: RoundedRectangle(cornerRadius: 8))
                }
                .disabled(tradeLoading || tradeQty.isEmpty)

                Spacer()
            }
            .padding()
            .presentationDetents([.medium])
            .presentationDragIndicator(.visible)
        }
        .toolbar {
            if showsWatchlistToolbar && appState.isLoggedIn {
                ToolbarItem(placement: .topBarTrailing) {
                    WatchlistStarButton(symbol: stock.symbol)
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
        .task {
            liveStock = try? await EpiphanyAPI.shared.fetchStockQuote(symbol: stock.symbol)
        }
    }

    /// The range picker for every tab, and the price chart's type picker.
    @ViewBuilder
    private var priceControls: some View {
        Picker("Range", selection: $selectedRange) {
            ForEach(ranges, id: \.self) { range in
                Text(LivePrice.rangeLabel(range)).tag(range)
            }
        }
        .pickerStyle(.segmented)
        .padding(.horizontal)

        if valuationPoints == nil {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(ChartType.allCases, id: \.self) { type in
                        Button {
                            chartType = type
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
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
                    }
                }
                .padding(.horizontal)
            }
        }
    }

    /// The bars to draw instead of the price, on the Market Cap and P/E tabs.
    private var valuationPoints: [ValuationHistory.Point]? { valuation?.points(for: metric, range: selectedRange) }

    struct OHLCPoint: Identifiable {
        let id: Int
        let date: Date
        let open: Double
        let high: Double
        let low: Double
        let close: Double
        var isUp: Bool { close >= open }
    }

    private var chartPoints: [(Date, Double)] {
        priceHistory.compactMap { point -> (Date, Double)? in
            guard let date = point.parsedDate else { return nil }
            return (date, point.close)
        }
    }

    private var ohlcPoints: [OHLCPoint] {
        priceHistory.enumerated().compactMap { i, point -> OHLCPoint? in
            guard let date = point.parsedDate,
                  let o = point.open, let h = point.high, let l = point.low else { return nil }
            return OHLCPoint(id: i, date: date, open: o, high: h, low: l, close: point.close)
        }
    }

    static func computeHeikinAshi(_ raw: [OHLCPoint]) -> [OHLCPoint] {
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

    private var heikinAshiPoints: [OHLCPoint] {
        Self.computeHeikinAshi(ohlcPoints)
    }

    private var smaPoints: [Indicators.DataPoint] {
        guard showSMA else { return [] }
        return Indicators.sma(prices: chartPoints, period: smaPeriod)
    }

    private var emaPoints: [Indicators.DataPoint] {
        guard showEMA else { return [] }
        return Indicators.ema(prices: chartPoints, period: emaPeriod)
    }

    private var stockAlerts: [PriceAlert] {
        // A results alert's target is a report time, not a price to draw.
        appState.activeAlerts.filter { $0.symbol == stock.symbol && $0.kind != "results" }
    }

    // ponytail: pulled out of a ternary in chartView; the mixed flatMap/keypath
    // expression blew the type-checker budget under Xcode 27. Control flow can't
    // live in the @ViewBuilder body, so it lives here.
    private static func priceRangeValues(usesOHLC: Bool, candles: [OHLCPoint], points: [(Date, Double)]) -> [Double] {
        if usesOHLC {
            var out: [Double] = []
            out.reserveCapacity(candles.count * 2)
            for c in candles {
                out.append(c.high)
                out.append(c.low)
            }
            return out
        }
        return points.map { $0.1 }
    }

    // ponytail: the 140-line Chart builder blew the type-checker budget under
    // Xcode 27. Split in two so each body is checked on its own.
    @ChartContentBuilder
    private func priceMarks(candleData: [OHLCPoint], points: [(Date, Double)]) -> some ChartContent {
            switch chartType {
            case .heikinAshi, .candles:
                ForEach(candleData) { c in
                    // Wick
                    RuleMark(
                        x: .value("Date", c.date),
                        yStart: .value("Low", c.low),
                        yEnd: .value("High", c.high)
                    )
                    .foregroundStyle(c.isUp ? Palette.successGreen : Palette.dangerRed)
                    .lineStyle(StrokeStyle(lineWidth: 1))
                    // Body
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
    private func overlayMarks() -> some ChartContent {
            // Indicators
            ForEach(smaPoints, id: \.date) { point in
                LineMark(
                    x: .value("Date", point.date),
                    y: .value("SMA", point.value),
                    series: .value("Series", "SMA")
                )
                .foregroundStyle(Palette.warningAmber)
                .lineStyle(StrokeStyle(lineWidth: 1.5))
            }

            ForEach(emaPoints, id: \.date) { point in
                LineMark(
                    x: .value("Date", point.date),
                    y: .value("EMA", point.value),
                    series: .value("Series", "EMA")
                )
                .foregroundStyle(Palette.slate)
                .lineStyle(StrokeStyle(lineWidth: 1.5))
            }

            ForEach(stockAlerts) { alert in
                RuleMark(y: .value("Alert", alert.targetPrice))
                    .foregroundStyle(alert.direction == .above ? Palette.successGreen : Palette.dangerRed)
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [6, 4]))
                    .annotation(position: .top, alignment: .trailing) {
                        Text(CurrencyFormatter.formatPrice(alert.targetPrice, decimals: 0))
                            .font(.caption2)
                            .foregroundStyle(alert.direction == .above ? Palette.successGreen : Palette.dangerRed)
                    }
            }

            if let scrubPrice {
                RuleMark(x: .value("Date", scrubPrice.date))
                    .foregroundStyle(.secondary.opacity(0.5))
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
                PointMark(x: .value("Date", scrubPrice.date), y: .value("Price", scrubPrice.price))
                    .foregroundStyle(Palette.appleBlue)
                    .symbolSize(50)
            }
    }


    /// `height: nil` lets the chart fill the full-screen cover; the indicator bar stays on the page.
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
        let p = (liveStock ?? stock).prevClose
        return ["live", "1m", "1d"].contains(selectedRange) && p > 0 ? p : nil
    }

    @ViewBuilder
    private func chartView(height: CGFloat? = 220) -> some View {
        let points = chartPoints
        let candleData: [OHLCPoint] = {
            switch chartType {
            case .heikinAshi: return heikinAshiPoints
            case .candles, .hollowCandles, .bars: return ohlcPoints
            default: return []
            }
        }()
        let usesOHLC = [.heikinAshi, .candles, .hollowCandles, .bars].contains(chartType)
        let allPrices = Self.priceRangeValues(usesOHLC: usesOHLC, candles: candleData, points: points) + [prevCloseLine].compactMap { $0 }
        let minPrice = allPrices.min() ?? 0
        let maxPrice = allPrices.max() ?? 0
        let padding = (maxPrice - minPrice) * 0.1

        VStack(spacing: 8) {
            Chart {
                priceMarks(candleData: candleData, points: points)
                overlayMarks()
                prevCloseMark()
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
                                        let changed = scrubPrice?.date != closest.0
                                        scrubPrice = (date: closest.0, price: closest.1)
                                        if changed {
                                            UISelectionFeedbackGenerator().selectionChanged()
                                        }
                                    }
                                }
                                .onEnded { _ in
                                    scrubPrice = nil
                                }
                        )
                }
            }
            .frame(height: height)
            .clipped()
            .padding(.horizontal)

            if height != nil { indicatorBar }
            if height != nil, chartPoints.count > 30 { OscillatorPane(prices: chartPoints).padding(.horizontal) }
        }
    }

    /// The chart on its own, edge to edge. Drag to read any point.
    private var fullChartView: some View {
        let intraday = ["live", "1m", "15m", "1d", "5d"].contains(selectedRange)
        return VStack(spacing: 16) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(stock.symbol)
                        .font(.headline)
                    Text(CurrencyFormatter.formatPrice(scrubPrice?.price ?? (liveStock ?? stock).price))
                        .font(.title.weight(.bold).monospacedDigit())
                        .contentTransition(.numericText())
                    Text(scrubPrice.map { $0.date.formatted(intraday ? .dateTime.month(.abbreviated).day().hour().minute() : .dateTime.month(.abbreviated).day().year()) }
                         ?? CurrencyFormatter.formatSignedPercent((liveStock ?? stock).changePercent))
                        .font(.callout.weight(.medium))
                        .foregroundStyle(scrubPrice == nil ? changeColor : Color.secondary)
                }
                Spacer()
                Button { fullChart = false } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.title2)
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close chart")
            }
            .padding(.horizontal)

            chartView(height: nil)

            Picker("Range", selection: $selectedRange) {
                ForEach(ranges, id: \.self) { Text(LivePrice.rangeLabel($0)).tag($0) }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal)
        }
        .padding(.vertical)
    }

    private var indicatorBar: some View {
        HStack(spacing: 8) {
            indicatorToggle("SMA \(smaPeriod)", isOn: $showSMA, color: Palette.warningAmber)
            indicatorToggle("EMA \(emaPeriod)", isOn: $showEMA, color: Palette.slate)
            Spacer()
            Button {
                showIndicatorConfig = true
            } label: {
                Image(systemName: "slider.horizontal.3").accessibilityLabel("Options")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Button {
                fullChart = true
            } label: {
                Image(systemName: "arrow.up.left.and.arrow.down.right").accessibilityLabel("Expand")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .accessibilityLabel("Full screen chart")
        }
        .padding(.horizontal)
        .sheet(isPresented: $showIndicatorConfig) {
            indicatorConfigSheet
                .presentationDetents([.medium])
        }
    }

    private func indicatorToggle(_ label: String, isOn: Binding<Bool>, color: Color) -> some View {
        Button {
            isOn.wrappedValue.toggle()
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } label: {
            Text(label)
                .font(.caption2.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(isOn.wrappedValue ? color.opacity(0.2) : .clear, in: Capsule())
                .overlay(Capsule().stroke(isOn.wrappedValue ? color : .secondary.opacity(0.3), lineWidth: 1))
                .foregroundStyle(isOn.wrappedValue ? color : .secondary)
        }
    }

    private var indicatorConfigSheet: some View {
        NavigationStack {
            Form {
                Section("SMA (Simple Moving Average)") {
                    Toggle("Enabled", isOn: $showSMA)
                    Stepper("Period: \(smaPeriod)", value: $smaPeriod, in: 5...200, step: 5)
                }
                Section("EMA (Exponential Moving Average)") {
                    Toggle("Enabled", isOn: $showEMA)
                    Stepper("Period: \(emaPeriod)", value: $emaPeriod, in: 5...200, step: 5)
                }
            }
            .navigationTitle("Indicators")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var xAxisFormat: Date.FormatStyle {
        switch selectedRange {
        case "live", "1m", "1d":
            return .dateTime.hour().minute()
        case "15m", "5d":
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

    /// Write-only calendar access: one all-day event on the earnings date.
    private func addEarningsToCalendar(_ ts: Double) {
        let store = EKEventStore()
        Task {
            guard (try? await store.requestWriteOnlyAccessToEvents()) == true else { return }
            let event = EKEvent(eventStore: store)
            event.title = "\(stock.symbol) earnings"
            event.startDate = Date(timeIntervalSince1970: ts)
            event.endDate = event.startDate
            event.isAllDay = true
            event.calendar = store.defaultCalendarForNewEvents
            if (try? store.save(event, span: .thisEvent)) != nil { earningsAdded = true }
        }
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

    private func loadRelatedNews() async {
        isLoadingNews = true
        defer { isLoadingNews = false }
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

struct StockDetailPageView: View {
    @Environment(AppState.self) private var appState
    let stocks: [Stock]
    let initialIndex: Int
    @State private var currentIndex: Int

    init(stocks: [Stock], initialIndex: Int) {
        self.stocks = stocks
        self.initialIndex = initialIndex
        _currentIndex = State(initialValue: initialIndex)
    }

    var body: some View {
        TabView(selection: $currentIndex) {
            ForEach(Array(stocks.enumerated()), id: \.element.id) { index, stock in
                StockDetailView(stock: stock, showsWatchlistToolbar: false)
                    .tag(index)
            }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        .navigationTitle(stocks.indices.contains(currentIndex) ? stocks[currentIndex].symbol : "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if appState.isLoggedIn, stocks.indices.contains(currentIndex) {
                ToolbarItem(placement: .topBarTrailing) {
                    WatchlistStarButton(symbol: stocks[currentIndex].symbol)
                }
            }
        }
    }
}

struct WatchlistStarButton: View {
    @Environment(AppState.self) private var appState
    let symbol: String

    private var isWatchlisted: Bool {
        appState.isInWatchlist(symbol)
    }

    var body: some View {
        Button {
            Task {
                if isWatchlisted {
                    await appState.removeWatchlistSymbol(symbol)
                } else {
                    await appState.addWatchlistSymbol(symbol)
                }
            }
        } label: {
            Image(systemName: isWatchlisted ? "star.fill" : "star")
                .foregroundStyle(isWatchlisted ? Palette.warningAmber : .secondary)
        }
    }

}

// Expands 1D x-axis to full trading day so early-session charts aren't a vertical line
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
        if ["live", "1d", "1m", "15m"].contains(selectedRange), let first = firstDate {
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

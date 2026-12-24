import SwiftUI

private struct TickerDisplayItem: Identifiable {
    let id: Int
    let symbol: String
    let priceText: String
    let changeColor: Color
    let sparklineData: [Double]?
}

/// The glide after a swipe, with the same slowdown as an iOS scroll view (0.998 per millisecond).
struct TickerGlide {
    static let timeConstant = 0.5
    let velocity: CGFloat
    let start: Date

    func distance(at date: Date) -> CGFloat {
        velocity * CGFloat(Self.timeConstant * (1 - exp(-max(date.timeIntervalSince(start), 0) / Self.timeConstant)))
    }

    func isMoving(at date: Date) -> Bool {
        abs(velocity) * CGFloat(exp(-max(date.timeIntervalSince(start), 0) / Self.timeConstant)) > 40
    }
}

struct TickerBarView: View {
    let appState: AppState
    var onSelectStock: ((Stock) -> Void)? = nil
    var showSparklines: Bool = false
    var height: CGFloat = 32

    @State private var contentWidth: CGFloat = 0
    // Swipe support: a drag pauses the auto-scroll and moves the strip by hand; on release it glides
    // to a stop and the marquee carries on from there.
    @GestureState private var drag: CGFloat = 0
    @GestureState private var isDragging = false
    @State private var glide: TickerGlide?
    @State private var lastDragEnd = Date.distantPast
    @State private var manualShift: CGFloat = 0
    @State private var pausedAt: Date?
    @State private var pausedTotal: TimeInterval = 0
    // Precomputed once per data change, not per animation frame -- formatting
    // currency + rebuilding this array at 60fps inside TimelineView was the
    // real cause of Markets-tab choppiness (competed with List scrolling).
    // Seeded synchronously in init (not just onAppear) -- a view whose first
    // render is EmptyView (items == []) can have SwiftUI skip onAppear
    // entirely, which left the ticker permanently blank.
    @State private var items: [TickerDisplayItem]

    private let itemSpacing: CGFloat = 18
    private var scrollSpeed: CGFloat { showSparklines ? 14 : 22 }

    init(appState: AppState, onSelectStock: ((Stock) -> Void)? = nil, showSparklines: Bool = false, height: CGFloat = 32) {
        self.appState = appState
        self.onSelectStock = onSelectStock
        self.showSparklines = showSparklines
        self.height = height
        _items = State(initialValue: Self.buildItems(from: appState, showSparklines: showSparklines))
    }

    var body: some View {
        Group {
            if items.isEmpty {
                EmptyView()
            } else {
                TimelineView(.animation(minimumInterval: 1.0 / 60.0)) { context in
                    let offset = scrollOffset(at: context.date)
                    HStack(spacing: itemSpacing) {
                        ForEach(items) { item in
                            Button {
                                guard !endedAsScroll() else { return }
                                if let stock = appState.stocks.first(where: { $0.symbol == item.symbol }) {
                                    onSelectStock?(stock)
                                }
                            } label: {
                                TickerItemView(item: item)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 12)
                    .fixedSize()
                    .background {
                        GeometryReader { proxy in
                            Color.clear
                                .task(id: proxy.size.width) {
                                    // Fires on first layout and every width change --
                                    // a 0-width pre-layout pass can't freeze the scroll
                                    contentWidth = (proxy.size.width + itemSpacing) / 2
                                }
                        }
                    }
                    .offset(x: -offset)
                }
                .contentShape(Rectangle())
                .simultaneousGesture(
                    DragGesture(minimumDistance: 8)
                        .updating($drag) { value, state, _ in state = value.translation.width }
                        .updating($isDragging) { _, state, _ in state = true }
                        .onChanged { _ in
                            guard pausedAt == nil else { return }
                            stopGlide()
                            pausedAt = Date()
                        }
                        .onEnded { value in
                            manualShift -= value.translation.width
                            glide = TickerGlide(velocity: -value.velocity.width, start: Date())
                            resume()
                        }
                )
                // A drag the system takes over never reaches onEnded; without this the tape stays frozen.
                .onChange(of: isDragging) { _, dragging in if !dragging { resume() } }
                .frame(height: height)
                .clipped()
                .background(.thinMaterial)
                .overlay(alignment: .bottom) {
                    Divider()
                }
            }
        }
        .onChange(of: appState.stocks.map(\.symbol)) { _, _ in items = Self.buildItems(from: appState, showSparklines: showSparklines) }
        .onChange(of: appState.stocks.map(\.price)) { _, _ in items = Self.buildItems(from: appState, showSparklines: showSparklines) }
    }

    private static func buildItems(from appState: AppState, showSparklines: Bool) -> [TickerDisplayItem] {
        let stocks = appState.stocks
        let looped = stocks + stocks
        return looped.enumerated().map { index, stock in
            TickerDisplayItem(
                id: index,
                symbol: stock.symbol,
                priceText: CurrencyFormatter.formatPrice(stock.price),
                changeColor: stock.change >= 0 ? Palette.successGreen : Palette.dangerRed,
                sparklineData: showSparklines ? appState.sparklineCache[stock.symbol] : nil
            )
        }
    }

    private func resume() {
        guard let pausedAt else { return }
        pausedTotal += Date().timeIntervalSince(pausedAt)
        self.pausedAt = nil
        lastDragEnd = Date()
    }

    private func stopGlide() {
        guard let glide else { return }
        manualShift += glide.distance(at: Date())
        self.glide = nil
    }

    /// True when the touch was a scroll, not a tap: a drag that just ended, or a touch that stops the glide.
    private func endedAsScroll() -> Bool {
        if pausedAt != nil || Date().timeIntervalSince(lastDragEnd) < 0.25 { return true }
        guard let glide, glide.isMoving(at: Date()) else { return false }
        stopGlide()
        return true
    }

    private func scrollOffset(at date: Date) -> CGFloat {
        guard contentWidth > 50 else { return 0 }
        let clock = (pausedAt ?? date).timeIntervalSinceReferenceDate - pausedTotal
        let distance = CGFloat(clock) * scrollSpeed + manualShift + (glide?.distance(at: date) ?? 0) - drag
        let wrapped = distance.truncatingRemainder(dividingBy: contentWidth)
        return wrapped < 0 ? wrapped + contentWidth : wrapped
    }
}

private struct TickerItemView: View {
    let item: TickerDisplayItem
    @ScaledMetric(relativeTo: .subheadline) var dotPitch: CGFloat = 1.75

    var body: some View {
        HStack(spacing: 6) {
            DotMatrixText(text: item.symbol, pitch: dotPitch)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(Palette.text)

            if let data = item.sparklineData, !data.isEmpty {
                SparklinePath(data: data, color: item.changeColor)
                    .frame(width: 32, height: 16)
            }

            DotMatrixText(text: item.priceText, pitch: dotPitch)
                .font(.subheadline.weight(.semibold).monospacedDigit())
                .foregroundStyle(item.changeColor)
        }
        .lineLimit(1)
    }
}

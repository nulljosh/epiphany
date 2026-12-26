import SwiftUI

struct TickerBarView: View {
    let appState: AppState
    var onSelectStock: ((Stock) -> Void)? = nil

    @State private var trackOffset: CGFloat = 0
    @State private var isHovering = false
    @State private var trackOverflows = false
    @State private var singleTrackWidth: CGFloat = 0

    private let itemSpacing: CGFloat = 18
    private let animationSpeed: CGFloat = 40

    private var visibleStocks: [Stock] {
        Array(appState.stocks.prefix(14))
    }

    private var stockIdentity: Int {
        var hasher = Hasher()
        for stock in visibleStocks { hasher.combine(stock.id) }
        return hasher.finalize()
    }

    var body: some View {
        // The track sits outside the GeometryReader, so a resize doesn't rebuild every price on every frame.
        Color.clear
            .overlay(alignment: .leading) {
                if !visibleStocks.isEmpty {
                    HStack(spacing: itemSpacing) {
                        tickerTrack(visibleStocks, measureWidth: true)
                        tickerTrack(visibleStocks, measureWidth: false)
                    }
                    .fixedSize(horizontal: true, vertical: false)
                    .offset(x: trackOffset)
                }
            }
            .contentShape(Rectangle())
            .onHover { hovering in
                isHovering = hovering
            }
            .background(overflowReader)
        .onChange(of: animationInputs) { _, _ in
            syncAnimation()
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity)
        .frame(height: 40)
        .background(.thinMaterial)
        .overlay(alignment: .bottom) {
            Divider()
        }
        .clipped()
    }

    private func tickerTrack(_ stocks: [Stock], measureWidth: Bool) -> some View {
        HStack(spacing: itemSpacing) {
            ForEach(stocks) { stock in
                Button {
                    onSelectStock?(stock)
                } label: {
                    TickerItemView(stock: stock)
                }
                .buttonStyle(.plain)
            }
        }
        .fixedSize(horizontal: true, vertical: false)
        .background(measureWidth ? AnyView(widthReader) : AnyView(EmptyView()))
    }

    private var widthReader: some View {
        GeometryReader { geo in
            Color.clear
                .onAppear { singleTrackWidth = geo.size.width }
                .onChange(of: geo.size.width) { _, w in singleTrackWidth = w }
        }
    }

    /// Only whether the track overflows is stored, so resizing doesn't redraw or restart the scroll on every frame.
    private var overflowReader: some View {
        GeometryReader { geo in
            let overflows = singleTrackWidth > geo.size.width
            Color.clear
                .onAppear { trackOverflows = overflows }
                .onChange(of: overflows) { _, new in trackOverflows = new }
        }
    }

    private var animationInputs: [Int] {
        [stockIdentity, Int(singleTrackWidth), trackOverflows ? 1 : 0, isHovering ? 1 : 0]
    }

    private func syncAnimation() {
        guard !isHovering, trackOverflows, visibleStocks.count > 1 else {
            withAnimation(.none) { trackOffset = 0 }
            return
        }

        let distance = singleTrackWidth + itemSpacing
        let duration = max(distance / animationSpeed, 12)

        trackOffset = 0
        withAnimation(.linear(duration: duration).repeatForever(autoreverses: false)) {
            trackOffset = -distance
        }
    }
}

private struct TickerItemView: View {
    let stock: Stock

    private var changeColor: Color {
        stock.change >= 0 ? Palette.successGreen : Palette.dangerRed
    }

    var body: some View {
        HStack(spacing: 6) {
            DotMatrixText(text: stock.symbol, pitch: 1.5)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.primary)

            DotMatrixText(text: CurrencyFormatter.formatPrice(stock.price), pitch: 1.5)
                .font(.caption.monospacedDigit())
                .foregroundStyle(changeColor)
        }
        .padding(.vertical, 2)
        .lineLimit(1)
        .fixedSize(horizontal: true, vertical: false)
    }
}

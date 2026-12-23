import SwiftUI

/// Boot animation on iPhone and Mac: the pin draws itself, the bars rise, Spark pops on.
struct SplashView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var drawn: [MarkShape.Part: CGFloat] = [:]
    @State private var tileScale: CGFloat = 0.86
    @State private var tileOpacity: Double = 0
    @State private var textOpacity: Double = 0
    @State private var hop = false
    @State private var sparkShown = false

    private let tile: CGFloat = 220

    var body: some View {
        ZStack {
            Rectangle()
                .fill(.background)
                .ignoresSafeArea()

            VStack(spacing: 28) {
                ZStack {
                    RoundedRectangle(cornerRadius: 49, style: .continuous)
                        .fill(LinearGradient(colors: [Color(hex: "5AAEFF"), Color(hex: "1462E0")],
                                             startPoint: .top, endPoint: .bottom))
                    ForEach(MarkShape.Part.allCases, id: \.self) { part in
                        let shape = MarkShape(part: part)
                        shape
                            .trim(from: 0, to: drawn[part] ?? 0)
                            .stroke(.white, style: StrokeStyle(lineWidth: shape.lineWidth * tile / 1024,
                                                               lineCap: .round, lineJoin: .round))
                            // bars hop once from their baseline (y 520 of 1024)
                            .scaleEffect(x: 1, y: part != .pin && hop ? 1.12 : 1,
                                         anchor: UnitPoint(x: 0.5, y: 520 / 1024))
                    }
                }
                .frame(width: tile, height: tile)
                // Spark, the mascot, pops up on the tile's corner like a sticker.
                .overlay(alignment: .bottomTrailing) {
                    Image("Mascot")
                        .resizable()
                        .scaledToFit()
                        .frame(width: tile * 0.42)
                        .offset(x: tile * 0.14, y: tile * 0.12)
                        .scaleEffect(sparkShown ? 1 : 0.1, anchor: .bottomTrailing)
                        .opacity(sparkShown ? 1 : 0)
                        .accessibilityHidden(true)
                }
                .scaleEffect(tileScale)
                .opacity(tileOpacity)

                Text("EPIPHANY")
                    .font(.system(.callout, weight: .light))
                    .tracking(8)
                    .foregroundStyle(.primary.opacity(0.5))
                    .opacity(textOpacity)
            }
        }
        .onAppear(perform: play)
    }

    private func play() {
        if reduceMotion {
            for part in MarkShape.Part.allCases { drawn[part] = 1 }
            tileScale = 1; tileOpacity = 1; textOpacity = 1; sparkShown = true
            return
        }
        withAnimation(.spring(response: 0.5, dampingFraction: 0.8)) { tileScale = 1; tileOpacity = 1 }
        // Pin first, then the bars, in the order you would draw it.
        for (i, part) in MarkShape.Part.allCases.enumerated() {
            withAnimation(.easeInOut(duration: 0.45).delay(0.15 + Double(i) * 0.14)) { drawn[part] = 1 }
        }
        withAnimation(.easeInOut(duration: 0.12).delay(1.3)) { hop = true }
        withAnimation(.spring(response: 0.3, dampingFraction: 0.35).delay(1.42)) { hop = false }
        withAnimation(.spring(response: 0.45, dampingFraction: 0.55).delay(1.0)) { sparkShown = true }
        withAnimation(.easeOut(duration: 0.4).delay(1.1)) { textOpacity = 1 }
    }
}

#Preview {
    SplashView()
}

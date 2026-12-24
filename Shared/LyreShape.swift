import SwiftUI

/// The Epiphany logo mark: the map pin with rising bars from icon.svg, drawn in its
/// 1024 space so it can animate (trim) instead of being a flat bitmap.
struct MarkShape: Shape {
    enum Part: CaseIterable { case pin, shortBar, middleBar, tallBar }
    var part: Part

    func path(in rect: CGRect) -> Path {
        let k = min(rect.width, rect.height) / 1024
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * k, y: rect.minY + y * k) }
        var path = Path()
        switch part {
        case .pin:
            // From the tip, up the left side, over the top and back down.
            path.move(to: p(512, 798))
            path.addLine(to: p(340.7, 562.8))
            path.addArc(center: p(512, 438), radius: 212 * k,
                        startAngle: .degrees(143.9), endAngle: .degrees(396.1), clockwise: false)
            path.closeSubpath()
        case .shortBar:
            path.move(to: p(432, 520)); path.addLine(to: p(432, 452))
        case .middleBar:
            path.move(to: p(512, 520)); path.addLine(to: p(512, 400))
        case .tallBar:
            path.move(to: p(592, 520)); path.addLine(to: p(592, 348))
        }
        return path
    }

    var lineWidth: CGFloat { part == .pin ? 72 : 48 }
}

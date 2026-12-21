import SwiftUI

/// One month's money as a flow: what came in on the left, where it went on the right. The sums are apart from the
/// drawing so they can be tested. Mirrors src/utils/moneyFlow.js.
struct MoneyFlow {
    struct Source: Identifiable, Equatable { let name: String; let amount: Double; let y: Double; let h: Double; var id: String { name } }
    struct Target: Identifiable {
        let name: String, amount: Double, color: Color
        var h = 0.0, y = 0.0, mid = 0.0, from = 0.0
        var id: String { name }
    }

    let sources: [Source]
    let targets: [Target]
    let height: Double

    /// Money in for a spending month's sortKey ("2026-11"), or 0.
    static func moneyIn(_ key: String, _ cashflow: [CashflowMonth]) -> Double {
        max(0, cashflow.first { $0.month == key }?.in ?? 0)
    }

    /// Both sides add up to the same total: money left over is a place it went, and spending past what came in has its
    /// own source, so nothing is stretched or hidden. Nil when nothing moved.
    init?(moneyIn: Double, rows: [SpendGroup.Row], unsorted: Double, size: Double = 200, slot: Double = 22) {
        let spent = rows.reduce(0) { $0 + $1.amount } + unsorted
        let total = max(moneyIn, spent)
        guard total > 0 else { return nil }
        let scale = size / total
        let left = moneyIn - spent
        var targets = rows.map { Target(name: $0.group.rawValue, amount: $0.amount, color: $0.group.color) }
        if unsorted > 0 { targets.append(Target(name: "Not sorted yet", amount: unsorted, color: .gray)) }
        if left > 0.005 { targets.append(Target(name: "Left over", amount: left, color: Color(red: 0, green: 0.72, blue: 0.66))) }
        var y = 0.0, from = 0.0
        for i in targets.indices { // a small category still gets a whole line for its label
            let h = targets[i].amount * scale
            let room = max(slot, h + 4)
            targets[i].h = h
            targets[i].y = y + (room - h) / 2
            targets[i].mid = y + room / 2
            targets[i].from = from
            y += room
            from += h
        }
        height = max(y, size)
        let top = (height - size) / 2
        for i in targets.indices { targets[i].from += top }
        var sources: [Source] = []
        if moneyIn > 0 { sources.append(Source(name: "Money in", amount: moneyIn, y: top, h: moneyIn * scale)) }
        if left < -0.005 { sources.append(Source(name: "Over what came in", amount: -left, y: top + moneyIn * scale, h: -left * scale)) }
        self.sources = sources
        self.targets = targets
    }
}

/// The drawing. The ribbons stretch with the card; the words never do.
struct MoneyFlowView: View {
    let flow: MoneyFlow

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            ZStack(alignment: .topTrailing) {
                ForEach(flow.sources) { s in
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(s.name).foregroundStyle(.secondary).multilineTextAlignment(.trailing)
                        Text(CurrencyFormatter.formatPrice(s.amount)).fontWeight(.semibold).monospacedDigit()
                    }
                    .minimumScaleFactor(0.7)
                    .frame(width: 78, alignment: .trailing)
                    .position(x: 39, y: s.y + s.h / 2)
                }
            }
            .frame(width: 78, height: flow.height)
            Canvas { context, size in
                for t in flow.targets {
                    let h = max(t.h, 1), mid = size.width / 2
                    var p = Path()
                    p.move(to: CGPoint(x: 0, y: t.from))
                    p.addCurve(to: CGPoint(x: size.width, y: t.y), control1: CGPoint(x: mid, y: t.from), control2: CGPoint(x: mid, y: t.y))
                    p.addLine(to: CGPoint(x: size.width, y: t.y + h))
                    p.addCurve(to: CGPoint(x: 0, y: t.from + h), control1: CGPoint(x: mid, y: t.y + h), control2: CGPoint(x: mid, y: t.from + h))
                    p.closeSubpath()
                    context.fill(p, with: .color(t.color.opacity(0.55)))
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: flow.height)
            ZStack {
                ForEach(flow.targets) { t in
                    HStack(spacing: 5) {
                        RoundedRectangle(cornerRadius: 2).fill(t.color).frame(width: 8, height: 8)
                        Text(t.name)
                        Spacer(minLength: 4)
                        Text(CurrencyFormatter.formatPrice(t.amount)).foregroundStyle(.secondary).monospacedDigit()
                    }
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .frame(width: 156)
                    .position(x: 78, y: t.mid)
                }
            }
            .frame(width: 156, height: flow.height)
        }
        .font(.caption)
        // Fixed-height lines: past this size the labels would run into each other. VoiceOver reads the sentence below.
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel((flow.sources.map { ($0.name, $0.amount) } + flow.targets.map { ($0.name, $0.amount) })
            .map { "\($0.0) \(CurrencyFormatter.formatPrice($0.1))" }.joined(separator: ", "))
    }
}

import SwiftUI

/// The US equity session from the New York clock, the same rule as the web (`src/utils/marketStatus.js`):
/// pre-market from 4:00, open 9:30 to 16:00, after hours to 20:00. Holidays are not known here,
/// so a holiday reads as an ordinary weekday.
enum MarketSession: Equatable {
    case pre, open, post, closed

    static func at(_ date: Date = .now) -> MarketSession {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "America/New_York")!
        let c = cal.dateComponents([.weekday, .hour, .minute], from: date)
        guard let day = c.weekday, (2...6).contains(day) else { return .closed }
        switch (c.hour ?? 0) * 60 + (c.minute ?? 0) {
        case 240..<570: return .pre
        case 570..<960: return .open
        case 960..<1200: return .post
        default: return .closed
        }
    }

    var line: String {
        switch self {
        case .open: "Market open"
        case .pre: "Pre-market"
        case .post: "After hours. At close 4:00 PM ET"
        case .closed: "Market closed. At close 4:00 PM ET"
        }
    }

    var color: Color {
        switch self {
        case .open: Palette.successGreen
        case .pre, .post: Palette.warningAmber
        case .closed: .secondary
        }
    }
}

/// The session line under a price, like Apple Stocks and Yahoo. Crypto trades all day, so it shows nothing.
struct MarketSessionLine: View {
    let symbol: String

    var body: some View {
        if !Allocation.isCrypto(symbol) {
            TimelineView(.periodic(from: .now, by: 60)) { context in
                let session = MarketSession.at(context.date)
                HStack(spacing: 6) {
                    Circle().fill(session.color).frame(width: 6, height: 6).accessibilityHidden(true)
                    Text(session.line)
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
        }
    }
}

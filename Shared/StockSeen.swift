import Foundation

/// When you last opened each stock, so its page can say how much news came out since. Kept on this device only.
/// Mirrors src/utils/stockSeen.js.
enum StockSeen {
    private static let key = "stockSeen"
    private static let keep = 200

    /// Notes this visit and returns the time of the one before, or nil for a stock you have never opened.
    static func visit(_ symbol: String, now: Date = .now, in defaults: UserDefaults = .standard) -> Date? {
        var seen = defaults.dictionary(forKey: key) as? [String: Double] ?? [:]
        let last = seen[symbol].map(Date.init(timeIntervalSince1970:))
        seen[symbol] = now.timeIntervalSince1970
        if seen.count > keep {
            seen = Dictionary(uniqueKeysWithValues: seen.sorted { $0.value > $1.value }.prefix(keep).map { ($0.key, $0.value) })
        }
        defaults.set(seen, forKey: key)
        return last
    }

    /// Stories published after `since`. None on a first visit: everything would be new, which says nothing.
    static func fresh(_ articles: [NewsArticle], since: Date?) -> [NewsArticle] {
        guard let since else { return [] }
        return articles.filter { ($0.publishedDate ?? .distantPast) > since }
    }

    static func label(_ count: Int) -> String { count == 1 ? "1 new story" : "\(count) new stories" }
}

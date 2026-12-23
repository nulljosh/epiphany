#if os(iOS)
import BackgroundTasks
#endif
import Foundation
import UserNotifications

/// Price alerts and new Pilots filings as local notifications. iOS wakes the app for a background refresh (best effort,
/// usually every 15 to 60 minutes); the Mac checks on a timer while it runs, menu bar included.
/// Either way we check active alerts against live quotes and post to Notification Center.
/// ponytail: on-device polling, not APNs. Server push needs an APNs key; swap this out when one exists.
enum AlertWatcher {
    static let taskID = "com.heyitsmejosh.epiphany.alerts"
    private static let firedKey = "alert_watcher_fired_ids"

    #if os(iOS)
    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: taskID)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }
    #endif

    /// Notifies once for each active alert whose target the live price has crossed.
    static func check() async {
        guard let alerts = try? await EpiphanyAPI.shared.fetchAlerts() else { return }
        let active = alerts.filter { !$0.triggered }
        guard !active.isEmpty else { return }
        let symbols = Array(Set(active.map(\.symbol)))
        guard let quotes = try? await EpiphanyAPI.shared.fetchQuotes(symbols: symbols) else { return }
        let prices = Dictionary(quotes.map { ($0.symbol, $0.price) }, uniquingKeysWith: { a, _ in a })
        let moves = Dictionary(quotes.map { ($0.symbol, $0.changePercent) }, uniquingKeysWith: { a, _ in a })

        var fired = Set(UserDefaults.standard.stringArray(forKey: firedKey) ?? [])
        // Earnings alerts need the report date, so only the server's email check fires them.
        for alert in active where !fired.contains(alert.id) && alert.kind != "earnings" && alert.kind != "results" && alert.kind != "digest" {
            guard let price = prices[alert.symbol] else { continue }
            // A move alert's target is a percent: fire on a day's move that big, up or down.
            guard alert.kind == "move" ? abs(moves[alert.symbol] ?? 0) >= alert.targetPrice : crossed(alert, price) else { continue }
            let content = UNMutableNotificationContent()
            content.title = "\(alert.symbol): \(alert.summary)"
            content.body = "Now \(CurrencyFormatter.formatPrice(price))."
            content.sound = .default
            try? await UNUserNotificationCenter.current()
                .add(UNNotificationRequest(identifier: "alert-\(alert.id)", content: content, trigger: nil))
            fired.insert(alert.id)
        }
        // Forget alerts that were deleted so the set doesn't grow forever.
        fired.formIntersection(alerts.map(\.id))
        UserDefaults.standard.set(Array(fired), forKey: firedKey)
    }

    /// The Pilots card's switch. Off until someone turns it on.
    static let filingAlertsKey = "pilot_filing_alerts"
    private static let filingsKey = "pilot_filings_seen"

    /// Notifies once for each Pilots investor whose latest filing isn't the one this device last saw.
    static func checkFilings() async {
        guard UserDefaults.standard.bool(forKey: filingAlertsKey),
              let pilots = try? await EpiphanyAPI.shared.fetchPilots() else { return }
        let seen = UserDefaults.standard.dictionary(forKey: filingsKey) as? [String: String] ?? [:]
        for pilot in newFilings(pilots, seen: seen) {
            let content = UNMutableNotificationContent()
            content.title = "\(pilot.name): new filing"
            content.body = "See the latest top holdings of \(pilot.fund) in Portfolio."
            content.sound = .default
            try? await UNUserNotificationCenter.current()
                .add(UNNotificationRequest(identifier: "filing-\(pilot.id)", content: content, trigger: nil))
        }
        rememberFilings(pilots)
    }

    /// Records the filings already out, so only later ones notify. An investor missing from a partial
    /// answer keeps their old record.
    static func rememberFilings(_ pilots: [Pilot]) {
        var seen = UserDefaults.standard.dictionary(forKey: filingsKey) as? [String: String] ?? [:]
        for pilot in pilots { seen[pilot.id] = pilot.filing }
        UserDefaults.standard.set(seen, forKey: filingsKey)
    }

    /// Investors whose filing changed. One with no record yet is a first sight, not news.
    static func newFilings(_ pilots: [Pilot], seen: [String: String]) -> [Pilot] {
        pilots.filter { pilot in seen[pilot.id].map { $0 != pilot.filing } ?? false }
    }

    static func crossed(_ alert: PriceAlert, _ price: Double) -> Bool {
        alert.direction == .above ? price >= alert.targetPrice : price <= alert.targetPrice
    }
}

extension PriceAlert {
    static let kinds: [(id: String, label: String)] = [("price", "Price"), ("move", "Moves %"), ("high52", "52W High"), ("low52", "52W Low"), ("earnings", "Earnings"), ("results", "Results"), ("digest", "Weekly")]

    /// One line for lists and banners, for every kind.
    var summary: String {
        let target = CurrencyFormatter.formatPrice(targetPrice)
        switch kind {
        case "earnings": return "earnings day"
        case "results": return "earnings results"
        case "move": return "moves \(targetPrice.formatted())% in a day"
        case "digest": return "Sunday email: what reports this week"
        case "high52": return "new 52 week high, past \(target)"
        case "low52": return "new 52 week low, under \(target)"
        default: return "\(direction == .above ? "above" : "below") \(target)"
        }
    }
}

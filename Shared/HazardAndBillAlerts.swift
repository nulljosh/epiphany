import CoreLocation
import SwiftUI
import UserNotifications

/// Hazards near you and upcoming bills, as local notifications that show on a locked phone. Both are off until
/// switched on in Settings. Hazards ride the same background check as price alerts; bills are handed to the
/// system ahead of time, so they arrive on time without the app running.
extension AlertWatcher {
    static let nearbyKey = "notify_nearby"
    static let billsKey = "notify_bills"
    private static let placeKey = "alert_watcher_place"
    private static let nearbyFiredKey = "alert_watcher_nearby_fired"
    /// iOS keeps at most 64 pending notifications per app.
    private static let maxBills = 40

    struct Hazard: Equatable { let id, title, body: String }
    struct BillReminder: Equatable { let date: Date; let title, body: String }

    static func requestAuthorization() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) ?? false
    }

    // MARK: - Hazards

    /// The background check can't ask for a location, so it uses the last real one the map got. Stays on the device.
    static func savePlace(_ p: CLLocationCoordinate2D) {
        UserDefaults.standard.set([p.latitude, p.longitude], forKey: placeKey)
    }

    static var lastPlace: CLLocationCoordinate2D? {
        guard let p = UserDefaults.standard.array(forKey: placeKey) as? [Double], p.count == 2 else { return nil }
        return CLLocationCoordinate2D(latitude: p[0], longitude: p[1])
    }

    static func checkNearby() async {
        let defaults = UserDefaults.standard
        guard defaults.bool(forKey: nearbyKey), let place = lastPlace else { return }
        let lat = place.latitude, lon = place.longitude
        async let quakes = EpiphanyAPI.shared.fetchEarthquakes(lat: lat, lon: lon)
        async let weather = EpiphanyAPI.shared.fetchWeatherAlerts(lat: lat, lon: lon)
        async let fires = EpiphanyAPI.shared.fetchWildfires(lat: lat, lon: lon)
        // One feed being down must not silence the others.
        let found = hazards(quakes: (try? await quakes) ?? [], weather: (try? await weather) ?? [],
                            fires: (try? await fires) ?? [], lat: lat, lon: lon)

        // The same hazard at most once a day.
        let now = Date.now.timeIntervalSince1970
        var fired = (defaults.dictionary(forKey: nearbyFiredKey) as? [String: Double] ?? [:]).filter { now - $0.value < 86400 }
        for hazard in found where fired[hazard.id] == nil {
            let content = UNMutableNotificationContent()
            content.title = hazard.title
            content.body = hazard.body
            content.sound = .default
            try? await UNUserNotificationCenter.current()
                .add(UNNotificationRequest(identifier: hazard.id, content: content, trigger: nil))
            fired[hazard.id] = now
        }
        defaults.set(fired, forKey: nearbyFiredKey)
    }

    /// M4+ quakes from the last 12 hours (the server keeps them within 500 km), severe weather warnings, and the
    /// closest wildfire within 50 km.
    static func hazards(quakes: [Earthquake], weather: [WeatherAlert], fires: [Wildfire],
                        lat: Double, lon: Double, now: Date = .now) -> [Hazard] {
        var out: [Hazard] = []
        for q in quakes where q.magnitude >= 4 {
            guard let at = q.occurredDate, now.timeIntervalSince(at) < 12 * 3600 else { continue }
            // USGS revises time and place after the fact, so the id is the ten minutes it struck in.
            out.append(Hazard(id: "quake-\(Int(at.timeIntervalSince1970 / 600))",
                              title: String(format: "M%.1f earthquake", q.magnitude), body: q.place ?? "Near you"))
        }
        for w in weather where ["severe", "extreme"].contains(w.severity.lowercased()) {
            out.append(Hazard(id: "weather-\(w.title)", title: w.title, body: w.summary ?? "Severe weather near you"))
        }
        let here = CLLocation(latitude: lat, longitude: lon)
        // "l" is NASA's low confidence: often a hot roof or sun glint.
        let closest = fires.filter { $0.confidence != "l" }
            .map { here.distance(from: CLLocation(latitude: $0.lat, longitude: $0.lon)) / 1000 }.min()
        if let closest, closest <= 50 {
            out.append(Hazard(id: "wildfire", title: "Wildfire nearby", body: "About \(max(1, Int(closest.rounded()))) km away."))
        }
        return out
    }

    // MARK: - Bills

    /// Replaces every pending bill reminder with the current list; clears them when the switch is off.
    static func scheduleBills(_ bills: [RecurringCharge]) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: (0..<maxBills).map { "bill-\($0)" })
        guard UserDefaults.standard.bool(forKey: billsKey) else { return }
        for (i, reminder) in billReminders(bills).prefix(maxBills).enumerated() {
            let content = UNMutableNotificationContent()
            content.title = reminder.title
            content.body = reminder.body
            content.sound = .default
            let when = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: reminder.date)
            center.add(UNNotificationRequest(identifier: "bill-\(i)", content: content,
                                             trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false)))
        }
    }

    /// 9am the day before each bill in the next 60 days, soonest first.
    static func billReminders(_ bills: [RecurringCharge], now: Date = .now) -> [BillReminder] {
        let cal = Calendar.current
        return CashProjection.billsByMonth(bills, today: now).flatMap(\.items).compactMap { due in
            guard let eve = cal.date(byAdding: .day, value: -1, to: due.date),
                  let at = cal.date(bySettingHour: 9, minute: 0, second: 0, of: eve), at > now else { return nil }
            // Dates and amounts are worked out from past statements, so say "about".
            return BillReminder(date: at, title: "\(due.charge.name) is due tomorrow",
                                body: "About \(CurrencyFormatter.formatPrice(due.charge.amount)).")
        }
    }
}

/// The two switches, shared by iOS and Mac Settings. A switch goes back off if notifications are not allowed.
struct NotificationToggles: View {
    static let footer = "Severe weather, M4+ earthquakes and wildfires near the last place the map found you, and a reminder the day before a bill. If a switch turns itself off, allow notifications for Epiphany in system settings."

    @Environment(AppState.self) private var appState
    @AppStorage(AlertWatcher.nearbyKey) private var nearby = false
    @AppStorage(AlertWatcher.billsKey) private var bills = false

    var body: some View {
        Toggle("Hazards nearby", isOn: $nearby)
            .onChange(of: nearby) { _, on in
                guard on else { return }
                Task {
                    if await AlertWatcher.requestAuthorization() { await AlertWatcher.checkNearby() } else { nearby = false }
                }
            }
        Toggle("Bill reminders", isOn: $bills)
            .onChange(of: bills) { _, on in
                guard on else { return AlertWatcher.scheduleBills([]) }
                Task {
                    guard await AlertWatcher.requestAuthorization() else { bills = false; return }
                    if appState.recurring.isEmpty { await appState.loadStatements() }
                    AlertWatcher.scheduleBills(appState.recurring)
                }
            }
    }
}

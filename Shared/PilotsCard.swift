import SwiftUI
import UserNotifications

/// A famous investor's top 10 holdings from their latest SEC 13F filing. Mirrors /api/pilots.
struct Pilot: Decodable, Identifiable {
    struct Holding: Decodable, Hashable {
        let ticker: String?
        let name: String
        let weight: Double
    }

    let id: String
    let name: String
    let fund: String
    let filedAt: String
    let quarterEnd: String
    let filing: String
    let newFiling: Bool?
    let positions: Int
    let topWeight: Double
    let holdings: [Holding]
    /// Return of the top 10 since the quarter ended, and SPY over the same days, as fractions.
    let returnSince: Double?
    let spySince: Double?

    /// Tickers in the top 10 that are also in `symbols` (uppercase).
    func shared(with symbols: Set<String>) -> [String] {
        holdings.compactMap(\.ticker).filter { symbols.contains($0) }
    }

    static func percent(_ x: Double?) -> String {
        x.map { String(format: "%+.1f%%", $0 * 100) } ?? "n/a"
    }
}

/// Pilots, the same on iOS and macOS: return since the quarter ended against the S&P 500 and the holdings
/// you share; tap one for its top 10. Read only. Mirrors PilotsCard.jsx.
struct PilotsCard: View {
    let holdings: [Portfolio.Holding]
    @State private var pilots: [Pilot]?
    @State private var openID: String?
    @State private var failed = false
    @AppStorage(AlertWatcher.filingAlertsKey) private var filingAlerts = false
    @State private var notificationsBlocked = false

    var body: some View {
        if !failed { // a missing card beats a broken one
            let mine = Set(holdings.map { $0.symbol.uppercased() })
            VStack(alignment: .leading, spacing: 10) {
                Text("Pilots").font(.headline)
                Text("Famous investors, from their latest SEC filing.").font(.caption).foregroundStyle(.secondary)
                if let pilots {
                    ForEach(pilots) { pilot in
                        row(pilot, mine: mine)
                        if openID == pilot.id { details(pilot, mine: mine) }
                        Divider()
                    }
                    alertSwitch(pilots)
                } else {
                    Text("Loading filings…").font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
            .task {
                guard pilots == nil else { return }
                do {
                    let loaded = try await EpiphanyAPI.shared.fetchPilots()
                    pilots = loaded
                    failed = loaded.isEmpty
                } catch {
                    // Leaving the tab cancels the load; the next visit tries again.
                    if !Task.isCancelled { failed = true }
                }
            }
        }
    }

    /// Turning it on asks for notifications; a no turns it back off and says where to allow them.
    @ViewBuilder
    private func alertSwitch(_ pilots: [Pilot]) -> some View {
        Toggle("Notify me about new filings", isOn: $filingAlerts)
            .toggleStyle(.switch)
            .font(.subheadline)
            .onChange(of: filingAlerts) { _, on in
                guard on else { return }
                notificationsBlocked = false
                AlertWatcher.rememberFilings(pilots)
                Task {
                    let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) ?? false
                    if !granted {
                        filingAlerts = false
                        notificationsBlocked = true
                    }
                }
            }
        if notificationsBlocked {
            Text("Notifications are off for Epiphany. Allow them in your device's settings, then try again.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func row(_ pilot: Pilot, mine: Set<String>) -> some View {
        let shared = pilot.shared(with: mine)
        return Button {
            openID = openID == pilot.id ? nil : pilot.id
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(pilot.name).font(.subheadline.weight(.semibold))
                        if pilot.newFiling == true {
                            Text("New filing").font(.caption2.weight(.semibold)).foregroundStyle(Palette.appleBlue)
                        }
                    }
                    Text(shared.isEmpty ? pilot.fund : "\(pilot.fund) · you both own \(shared.joined(separator: ", "))")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 2) {
                    Text(Pilot.percent(pilot.returnSince))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(color(pilot.returnSince))
                    Text("S&P 500 \(Pilot.percent(pilot.spySince)) since \(day(pilot.quarterEnd))")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                .monospacedDigit()
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(openID == pilot.id ? "Hides the top holdings" : "Shows the top holdings")
    }

    private func details(_ pilot: Pilot, mine: Set<String>) -> some View {
        let peak = max(pilot.holdings.first?.weight ?? 0, 0.01)
        let share = Int((pilot.topWeight * 100).rounded())
        return VStack(alignment: .leading, spacing: 6) {
            ForEach(pilot.holdings, id: \.self) { h in
                HStack(spacing: 10) {
                    Text(h.ticker ?? h.name)
                        .fontWeight(.semibold)
                        .foregroundStyle(mine.contains(h.ticker ?? "") ? Palette.appleBlue : Color.primary)
                        .lineLimit(1)
                        .frame(width: 60, alignment: .leading)
                    ProgressView(value: min(1, h.weight / peak))
                        .tint(Palette.appleBlue)
                        .accessibilityHidden(true)
                    Text(String(format: "%.1f%%", h.weight * 100))
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                        .frame(width: 50, alignment: .trailing)
                }
                .font(.caption)
            }
            Text("Top \(pilot.holdings.count) of \(pilot.positions) positions, \(share)% of the reported value. Filed \(day(pilot.filedAt)).")
                .font(.caption2)
                .foregroundStyle(.secondary)
            if let url = URL(string: pilot.filing) {
                Link("Read the filing", destination: url).font(.caption2)
            }
        }
    }

    private func color(_ x: Double?) -> Color {
        guard let x else { return .secondary }
        return x >= 0 ? Palette.successGreen : Palette.dangerRed
    }

    private func day(_ iso: String) -> String {
        ISO8601DateFormatter.dateOnly(iso)?.formatted(.dateTime.month(.abbreviated).day().year()) ?? iso
    }
}

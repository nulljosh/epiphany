import SwiftUI

/// The Plaid bank link (RBC, Wealthsimple and other Canadian banks). Each status call pulls new
/// transactions into one statement per month. Owner only on the server, so most people never see it.
@MainActor @Observable final class BankLink {
    var response: EpiphanyAPI.BankResponse?
    var busy = false
    var message: String?
    var configured: Bool { response?.configured == true }

    static let footer = "Wealthsimple, RBC banking and Direct Investing, and other Canadian banks, read only through Plaid. Link as many as you like. Each month becomes a statement on its own, with no PDF to upload."

    /// Returns a hosted Plaid sign-in URL to open, if the action produced one.
    func run(_ action: String, itemId: String? = nil, appState: AppState) async -> URL? {
        busy = true
        defer { busy = false }
        do {
            let r = try await EpiphanyAPI.shared.bank(action: action, itemId: itemId)
            if let link = r.linkUrl { return URL(string: link) }
            response = action == "disconnect" ? try await EpiphanyAPI.shared.bank(action: "status") : r
            message = nil
            if action == "status", !(r.banks ?? []).isEmpty { await appState.loadStatements() }
        } catch {
            if action != "status" { message = "Bank link failed. Try again in a minute." }
        }
        return nil
    }
}

/// The rows; the caller frames them (a List Section on iPhone, a settings card on the Mac).
struct BankRows: View {
    @Environment(AppState.self) private var appState
    @Environment(\.openURL) private var openURL
    let link: BankLink

    var body: some View {
        ForEach(link.response?.banks ?? []) { b in
            HStack {
                Label(b.name, systemImage: b.stopped == true ? "exclamationmark.triangle.fill" : "building.columns")
                    .foregroundStyle(b.stopped == true ? .orange : .primary)
                Spacer()
                if b.stopped == true { Button("Reconnect") { go("connect") } }
                Button("Disconnect", role: .destructive) { go("disconnect", itemId: b.itemId) }
            }
            .disabled(link.busy)
        }
        Button((link.response?.banks ?? []).isEmpty ? "Connect bank" : "Connect another bank") { go("connect") }
            .disabled(link.busy)
        if let message = link.message { Text(message).font(.caption).foregroundStyle(.secondary) }
    }

    private func go(_ action: String, itemId: String? = nil) {
        Task { if let url = await link.run(action, itemId: itemId, appState: appState) { openURL(url) } }
    }
}

/// Every brokerage login with a name to show, two at the same broker numbered so each can be told apart.
func brokerRows(_ connections: [EpiphanyAPI.BrokerSyncResponse.Connection]) -> [(id: String, name: String, stopped: Bool)] {
    connections.enumerated().map { i, c in
        let name = c.brokerName ?? "Brokerage"
        let seen = connections[..<i].filter { ($0.brokerName ?? "Brokerage") == name }.count
        let total = connections.filter { ($0.brokerName ?? "Brokerage") == name }.count
        return (c.id, total > 1 ? "\(name) \(seen + 1)" : name, c.disabled == true)
    }
}

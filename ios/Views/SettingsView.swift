import SwiftUI
import UIKit

struct SettingsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.openURL) private var openURL
    @AppStorage("app_theme") private var rawTheme = "system"
    @State private var showDeleteAccount = false
    @State private var isUploadingAvatar = false
    @State private var showPro = false
    @State private var avatarError: String?
    @State private var showChangeName = false
    @State private var brokerConnecting = false
    @State private var bankLink = BankLink()
    @Environment(\.scenePhase) private var scenePhase
    @State private var brokerStatus: String?
    @State private var brokerLinkURL: URL?
    // A broker whose login expired: SnapTrade marks it disabled and its old numbers stay up looking current.
    @State private var staleBroker: String?
    @State private var brokerConnections: [EpiphanyAPI.BrokerSyncResponse.Connection] = []


    var body: some View {
        NavigationStack {
            Group {
                settingsList
            }
            .navigationTitle("Settings")
        }
        .sheet(isPresented: $showPro) { ProPlansView { await appState.checkSession() } }
        .onAppear {
            appState.loadAvatar()
            appState.restoreBrokerageSelection()
        }
        // Back from the Plaid sign-in in the browser: status finishes the link and pulls new months.
        .task(id: "\(scenePhase)\(appState.isLoggedIn)") { if scenePhase == .active, appState.isLoggedIn { _ = await bankLink.run("status", appState: appState) } }
        .task(id: appState.isLoggedIn) {
            guard appState.brokerLinked, let r = try? await EpiphanyAPI.shared.syncBroker() else { return }
            staleBroker = r.connections?.first { $0.disabled == true }?.brokerName
            brokerConnections = r.connections ?? []
        }
        .sheet(item: $brokerLinkURL) { url in
            SafariView(url: url)
                .ignoresSafeArea()
                .onDisappear {
                    // Portal closed -- re-sync so the new link registers
                    Task { await connectBrokerage() }
                }
        }
    }

    private func connectBrokerage(broker: String? = nil, action: String? = nil) async {
        brokerConnecting = true
        defer { brokerConnecting = false }
        // SnapTrade registration can transiently drop the connection -- retry
        // once before surfacing an error so one flaky request doesn't fail the flow.
        for attempt in 1...2 {
            do {
                let result = try await EpiphanyAPI.shared.syncBroker(broker: broker, action: action)
                if result.upgradeRequired == true {
                    brokerStatus = "Connecting another brokerage is part of Epiphany Pro."
                    return
                }
                if let link = result.linkUrl, let url = URL(string: link) {
                    brokerStatus = nil
                    brokerLinkURL = url
                } else if result.linked == true {
                    staleBroker = result.connections?.first { $0.disabled == true }?.brokerName
                    brokerConnections = result.connections ?? []
                    let names = (result.connections ?? []).compactMap { $0.brokerName }.filter { !$0.isEmpty }
                    let brokerName = names.isEmpty ? "" : names.joined(separator: ", ")
                    appState.saveBrokerageSelection(linked: true, name: brokerName)
                    brokerStatus = brokerName.isEmpty ? "Brokerage linked" : "Connected: \(brokerName)"
                    await appState.loadFinanceData()
                } else if result.skipped == true {
                    brokerStatus = "Brokerage sync not configured on the server"
                }
                return
            } catch {
                if attempt == 2 {
                    brokerStatus = "Connect failed: \(error.localizedDescription)"
                } else {
                    try? await Task.sleep(for: .seconds(1))
                }
            }
        }
    }

    /// One login by id, or every one when id is nil.
    private func disconnectBrokerage(id: String? = nil) async {
        brokerConnecting = true
        defer { brokerConnecting = false }
        do {
            try await EpiphanyAPI.shared.disconnectBroker(connectionId: id)
            brokerConnections.removeAll { id == nil || $0.id == id }
            if brokerConnections.isEmpty {
                appState.clearBrokerageSelection()
            } else {
                appState.saveBrokerageSelection(linked: true, name: brokerConnections.compactMap(\.brokerName).joined(separator: ", "))
            }
            brokerStatus = "Brokerage disconnected"
            await appState.loadFinanceData()
        } catch {
            brokerStatus = "Disconnect failed: \(error.localizedDescription)"
        }
    }

    private var settingsList: some View {
        List {
            if appState.isLoggedIn {
                Section {
                    HStack(spacing: 10) {
                        avatarPickerButton
                        .buttonStyle(.plain)

                        VStack(alignment: .leading, spacing: 2) {
                            if let name = appState.user?.name, !name.isEmpty {
                                Text(name)
                                    .font(.body.weight(.semibold))
                            }
                            Text(appState.user?.email ?? "")
                                .font(.subheadline)
                                .foregroundStyle(appState.user?.name != nil ? .secondary : .primary)
                        }
                    }
                    .padding(.vertical, 2)
                }

                Section("Brokerage") {
                    if appState.brokerLinked {
                        if let stale = staleBroker {
                            Button {
                                Task { await connectBrokerage(action: "reconnect") }
                            } label: {
                                Label("Reconnect \(stale), it stopped syncing", systemImage: "exclamationmark.triangle.fill")
                                    .foregroundStyle(.orange)
                            }
                            .disabled(brokerConnecting)
                        }
                        if brokerConnections.isEmpty {
                            if !appState.brokerName.isEmpty {
                                Label(appState.brokerName, systemImage: "checkmark.circle.fill")
                                    .foregroundStyle(.secondary)
                            }
                            Button(role: .destructive) {
                                Task { await disconnectBrokerage() }
                            } label: {
                                Label("Disconnect brokerage", systemImage: "link.badge.minus")
                            }
                            .disabled(brokerConnecting)
                        }
                        // One row per login, as many as are linked, each with its own disconnect.
                        ForEach(brokerRows(brokerConnections), id: \.id) { row in
                            HStack {
                                Label(row.name, systemImage: row.stopped ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                                    .foregroundStyle(row.stopped ? .orange : .secondary)
                                Spacer()
                                Button("Disconnect", role: .destructive) { Task { await disconnectBrokerage(id: row.id) } }
                                    .buttonStyle(.borderless)
                                    .disabled(brokerConnecting)
                            }
                        }
                        Button {
                            Task { await connectBrokerage(action: "connect-additional") }
                        } label: {
                            Label("Connect another brokerage", systemImage: "plus.circle")
                        }
                        .disabled(brokerConnecting)
                    } else {
                        // No hardcoded broker shortcuts -- the v4 connection
                        // portal shows the full searchable broker list.
                        Button {
                            Task { await connectBrokerage() }
                        } label: {
                            HStack {
                                Label("Connect brokerage", systemImage: "link")
                                Spacer()
                                if brokerConnecting {
                                    ProgressView()
                                        .controlSize(.small)
                                }
                            }
                        }
                        .disabled(brokerConnecting)
                    }
                    if let status = brokerStatus {
                        Text(status)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }

                if bankLink.configured {
                    Section { BankRows(link: bankLink) } header: { Text("Bank statements") } footer: { Text(BankLink.footer) }
                }

                Section("Map") {
                    NavigationLink("Map Sources") {
                        MapSourcesSettingsView()
                    }
                }

                Section { NotificationToggles() } header: { Text("Notifications") } footer: { Text(NotificationToggles.footer) }

                if appState.user?.tier != "pro" {
                    Section {
                        Button("Get Epiphany Pro") { showPro = true }
                    } footer: {
                        Text("Live prices, price alerts, the Daily Brief and brokerage sync. Try it free for 3 days.")
                    }
                }

                Section("Account") {
                    Button("Change Name") {
                        showChangeName = true
                    }
                    NavigationLink("Security") {
                        SecuritySection()
                            .environment(appState)
                    }
                }

                // Appearance at the bottom of the settings, above Sign Out and Danger Zone (Joshua, 2026-11-18).
                Section("Appearance") {
                    AppearancePicker(rawTheme: $rawTheme)
                        .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16))
                }

                Section {
                    Button(role: .destructive) {
                        Task { await appState.logout() }
                    } label: {
                        Text("Sign Out")
                            .frame(maxWidth: .infinity, alignment: .center)
                    }
                }

                Section("Danger Zone") {
                    Button(role: .destructive) {
                        showDeleteAccount = true
                    } label: {
                        Text("Delete Account")
                    }
                }
            } else {
                Section {
                    Button("Sign In") {
                        appState.showLoginInRegisterMode = false
                        appState.showLogin = true
                    }
                    .frame(maxWidth: .infinity, alignment: .center)
                    .tint(Palette.appleBlue)

                    Button("Register") {
                        appState.showLoginInRegisterMode = true
                        appState.showLogin = true
                    }
                    .frame(maxWidth: .infinity, alignment: .center)
                }

                // Map and appearance work without an account, so signed-out users get them too.
                Section("Map") {
                    NavigationLink("Map Sources") {
                        MapSourcesSettingsView()
                    }
                }

                Section("Appearance") {
                    AppearancePicker(rawTheme: $rawTheme)
                        .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16))
                }
            }
        }
        .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 80) }
        .sheet(isPresented: $showChangeName) {
            ChangeNameSheet()
                .environment(appState)
        }
        .sheet(isPresented: $showDeleteAccount) {
            DeleteAccountSheet()
                .environment(appState)
        }
    }


    private var avatarPickerButton: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                guard !isUploadingAvatar else { return }
                Task { await generateAndUploadAvatar() }
            } label: {
                ZStack {
                    if let data = appState.avatarImageData,
                       let uiImage = UIImage(data: data) {
                        Image(uiImage: uiImage)
                            .resizable()
                            .scaledToFit()
                            .frame(width: 44, height: 44)
                            .clipShape(Circle())
                            .frame(width: 56, height: 56)
                    } else {
                        Circle()
                            .fill(Palette.appleBlue.opacity(0.2))
                            .frame(width: 56, height: 56)
                        Text(avatarInitial)
                            .font(.title2.weight(.semibold))
                            .foregroundStyle(Palette.appleBlue)
                    }
                    if isUploadingAvatar {
                        Circle()
                            .fill(.black.opacity(0.5))
                            .frame(width: 56, height: 56)
                        ProgressView()
                            .tint(Palette.text)
                    }
                }
            }
            if let error = avatarError {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .padding(.horizontal)
            }
        }
    }

    private var avatarInitial: String {
        if let name = appState.user?.name, let first = name.first {
            return String(first).uppercased()
        }
        guard let email = appState.user?.email, let first = email.first else { return "?" }
        return String(first).uppercased()
    }

    @MainActor
    private func generateAndUploadAvatar() async {
        isUploadingAvatar = true
        guard let (jpegData, _) = try? await URLSession.shared.data(from: Self.randomGodAvatarURL()),
              UIImage(data: jpegData) != nil else {
            avatarError = "Couldn't load an avatar. Try again."
            isUploadingAvatar = false
            return
        }
        appState.saveAvatarData(jpegData)
        do {
            let avatarUrl = try await EpiphanyAPI.shared.uploadAvatar(imageData: jpegData)
            if var user = appState.user {
                user.avatarUrl = avatarUrl
                user.avatarUpdatedAt = Int(Date().timeIntervalSince1970)
                appState.user = user
            }
            avatarError = nil
        } catch {
            avatarError = error.localizedDescription
        }
        isUploadingAvatar = false
    }

    // 18 Wall Street still lifes, the same files the web app serves.
    private static func randomGodAvatarURL() -> URL {
        URL(string: "https://epiphany.jaybulb.com/avatars/street/\(Int.random(in: 0..<18)).jpg")!
    }

}

private struct ChangeEmailSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss

    @State private var newEmail = ""
    @State private var password = ""
    @State private var isSubmitting = false
    @State private var localError: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("New Email") {
                    TextField("name@example.com", text: $newEmail)
                        .textContentType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.emailAddress)
                }

                Section("Confirm Password") {
                    SecureField("Current password", text: $password)
                        .textContentType(.password)
                }

                if let localError {
                    Section {
                        Text(localError)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button(isSubmitting ? "Updating..." : "Update Email") {
                        Task { await submit() }
                    }
                    .disabled(isSubmitting || newEmail.isEmpty || password.isEmpty)
                }
            }
            .navigationTitle("Change Email")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    private func submit() async {
        isSubmitting = true
        defer { isSubmitting = false }
        let success = await appState.changeEmail(to: newEmail.trimmingCharacters(in: .whitespacesAndNewlines), password: password)
        if success {
            dismiss()
        } else {
            localError = appState.error
        }
    }
}

private struct ChangePasswordSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss

    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""
    @State private var isSubmitting = false
    @State private var localError: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Current Password") {
                    SecureField("Current password", text: $currentPassword)
                        .textContentType(.password)
                }

                Section("New Password") {
                    SecureField("New password", text: $newPassword)
                        .textContentType(.newPassword)
                    SecureField("Confirm new password", text: $confirmPassword)
                        .textContentType(.newPassword)
                }

                if let localError {
                    Section {
                        Text(localError)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button(isSubmitting ? "Updating..." : "Update Password") {
                        Task { await submit() }
                    }
                    .disabled(isSubmitting || currentPassword.isEmpty || newPassword.isEmpty || confirmPassword.isEmpty)
                }
            }
            .navigationTitle("Change Password")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    private func submit() async {
        guard newPassword == confirmPassword else {
            localError = "Passwords do not match"
            return
        }
        guard newPassword.count >= 8 else {
            localError = "Password must be at least 8 characters"
            return
        }

        isSubmitting = true
        defer { isSubmitting = false }
        let success = await appState.changePassword(currentPassword: currentPassword, newPassword: newPassword)
        if success {
            dismiss()
        } else {
            localError = appState.error
        }
    }
}

private struct DeleteAccountSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss

    @State private var password = ""
    @State private var isSubmitting = false
    @State private var localError: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("This permanently deletes your Epiphany account and associated data.")
                        .foregroundStyle(.secondary)
                    Text("A subscription bought on the web is cancelled for you. One bought in the App Store is not: cancel it in your Apple Account settings.")
                        .foregroundStyle(.secondary)
                }

                Section("Confirm Password") {
                    SecureField("Current password", text: $password)
                        .textContentType(.password)
                }

                if let localError {
                    Section {
                        Text(localError)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button(isSubmitting ? "Deleting..." : "Delete Account", role: .destructive) {
                        Task { await submit() }
                    }
                    .disabled(isSubmitting || password.isEmpty)
                }
            }
            .navigationTitle("Delete Account")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    private func submit() async {
        isSubmitting = true
        defer { isSubmitting = false }
        let success = await appState.deleteAccount(password: password)
        if success {
            dismiss()
        } else {
            localError = appState.error
        }
    }
}


private struct ChangeNameSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var isSubmitting = false
    @State private var localError: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Display Name") {
                    TextField("Your name", text: $name)
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                }

                if let localError {
                    Section {
                        Text(localError)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button(isSubmitting ? "Saving..." : "Save") {
                        Task { await submit() }
                    }
                    .disabled(isSubmitting || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .navigationTitle("Change Name")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel") { dismiss() }
                }
            }
            .onAppear {
                name = appState.user?.name ?? ""
            }
        }
    }

    private func submit() async {
        isSubmitting = true
        defer { isSubmitting = false }
        let success = await appState.changeName(name: name.trimmingCharacters(in: .whitespaces))
        if success {
            dismiss()
        } else {
            localError = appState.error
        }
    }
}

struct MapSourcesSettingsView: View {
    @AppStorage("showEarthquakes") private var showEarthquakes = true
    @AppStorage("showFlights") private var showFlights = true
    @AppStorage("showHighAltFlights") private var showHighAltFlights = false
    @AppStorage("showIncidents") private var showIncidents = true
    @AppStorage("showWeatherAlerts") private var showWeatherAlerts = true
    @AppStorage("showCrime") private var showCrime = true
    @AppStorage("showLocalEvents") private var showLocalEvents = true
    @AppStorage("showTraffic") private var showTraffic = true
    @AppStorage("showWildfires") private var showWildfires = true
    @AppStorage("showRainRadar") private var showRainRadar = false
    @AppStorage("showStorms") private var showStorms = true
    @AppStorage("showAQI") private var showAQI = true
    @AppStorage("situation.mapLayer") private var mapLayerRaw = MapLayerStyle.standard.rawValue

    var body: some View {
        List {
            Section {
                Picker("Map Style", selection: $mapLayerRaw) {
                    ForEach(MapLayerStyle.allCases, id: \.rawValue) { style in
                        Label(style.label, systemImage: style.icon).tag(style.rawValue)
                    }
                }
            }
            Section {
                Toggle("Earthquakes", isOn: $showEarthquakes)
                Toggle("Flights", isOn: $showFlights)
                if showFlights {
                    Toggle("High-Altitude Flights (>35,000 ft)", isOn: $showHighAltFlights)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    FlightKindToggles()
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                Toggle("Incidents", isOn: $showIncidents)
                Toggle("Weather Alerts", isOn: $showWeatherAlerts)
                Toggle("Crime", isOn: $showCrime)
                Toggle("Local Events", isOn: $showLocalEvents)
                Toggle("Traffic", isOn: $showTraffic)
                Toggle("Wildfires", isOn: $showWildfires)
                Toggle("Air Quality", isOn: $showAQI)
                Toggle("Rain Radar", isOn: $showRainRadar)
                Toggle("Tropical Storms", isOn: $showStorms)
            }
        }
        .navigationTitle("Map Sources")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct SecuritySection: View {
    @Environment(AppState.self) private var appState
    @State private var showChangeEmail = false
    @State private var showChangePassword = false

    var body: some View {
        List {
            Section {
                Button("Change Email") { showChangeEmail = true }
                Button("Change Password") { showChangePassword = true }
            }
        }
        .navigationTitle("Security")
        .sheet(isPresented: $showChangeEmail) {
            ChangeEmailSheet().environment(appState)
        }
        .sheet(isPresented: $showChangePassword) {
            ChangePasswordSheet().environment(appState)
        }
    }
}

private struct AppearancePicker: View {
    @Binding var rawTheme: String
    private let options = [("light", "Light"), ("dark", "Dark"), ("system", "System")]

    var body: some View {
        HStack(spacing: 12) {
            ForEach(options, id: \.0) { id, label in
                Button { rawTheme = id } label: {
                    VStack(spacing: 8) {
                        themePreview(id)
                            .frame(height: 56)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .stroke(rawTheme == id ? Color.accentColor : Color.primary.opacity(0.12), lineWidth: 2)
                            )
                        Text(label)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(rawTheme == id ? Color.accentColor : Color.secondary)
                    }
                }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity)
            }
        }
    }

    @ViewBuilder
    private func themePreview(_ id: String) -> some View {
        switch id {
        case "light":
            RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color(white: 0.92))
        case "dark":
            RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color(white: 0.12))
        default:
            GeometryReader { geo in
                ZStack {
                    Color(white: 0.92)
                    Path { p in
                        p.move(to: CGPoint(x: geo.size.width, y: 0))
                        p.addLine(to: CGPoint(x: geo.size.width, y: geo.size.height))
                        p.addLine(to: CGPoint(x: 0, y: geo.size.height))
                        p.closeSubpath()
                    }.fill(Color(white: 0.12))
                }
            }
        }
    }
}

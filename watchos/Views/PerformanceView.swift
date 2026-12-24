import Charts
import SwiftUI
import WatchKit

/// Net worth, returns against the S&P 500, a custom range, monthly returns and hit rate from the daily snapshots.
/// The sums are in Shared/Performance.swift, the same ones the iPhone and Mac card uses.
struct PerformanceView: View {
    private enum Phase { case loading, signedOut, failed, ready }

    @State private var phase = Phase.loading
    @State private var series: [Performance.Point] = []
    @State private var bench: [Performance.Point] = []
    @State private var pickedStart: Date?
    @State private var pickedEnd: Date?
    @State private var email = ""
    @State private var password = ""
    @State private var signInError: String?
    @State private var isSigningIn = false

    private static let monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                heading("NET WORTH")
                switch phase {
                case .loading:
                    ProgressView().frame(maxWidth: .infinity)
                case .signedOut:
                    signInForm
                case .failed:
                    note("Could not load your history.")
                    Button("Try again") { Task { await load() } }
                case .ready:
                    // One saved day is not a line.
                    if series.count >= 2 {
                        performance
                    } else {
                        note("This page fills in after two saved days.")
                    }
                    Button("Sign out") { Task { await signOut() } }
                        .padding(.top, 8)
                }
            }
            .padding(.horizontal, 4)
        }
        .task { await load() }
    }

    // MARK: - Loading

    private func load() async {
        if phase == .failed { phase = .loading }
        do {
            series = try Performance.series(from: try await WatchAPI.shared.fetchNetWorthHistory())
            phase = .ready
        } catch let error as URLError where error.code == .userAuthenticationRequired {
            series = []
            phase = .signedOut
            return
        } catch {
            // Keep what is already on screen.
            if phase != .ready { phase = .failed }
            return
        }
        if let closes = try? await WatchAPI.shared.fetchSP500History() {
            bench = Performance.sorted(closes.map { Performance.Point(date: $0.date, value: $0.close) })
        }
    }

    private func signIn() async {
        isSigningIn = true
        signInError = nil
        do {
            try await WatchAPI.shared.login(email: email, password: password)
            password = ""
            phase = .loading
            await load()
        } catch let error as URLError where error.code == .userAuthenticationRequired {
            signInError = "Wrong email or password."
        } catch {
            signInError = "Could not sign in. Try again in a few minutes."
        }
        isSigningIn = false
    }

    private func signOut() async {
        await WatchAPI.shared.logout()
        series = []
        pickedStart = nil
        pickedEnd = nil
        phase = .signedOut
    }

    // MARK: - Sign in

    @ViewBuilder private var signInForm: some View {
        note("Sign in to see your own history.")
        TextField("Email", text: $email)
            .textContentType(.username)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        SecureField("Password", text: $password)
            .textContentType(.password)
        Button(isSigningIn ? "Signing in" : "Sign in") { Task { await signIn() } }
            .disabled(isSigningIn || email.isEmpty || password.isEmpty)
        if let signInError {
            Text(signInError).font(.caption2).foregroundStyle(Color.loss)
        }
        note("If you joined with Google or Apple, use Forgot password on the website to set a password first.")
    }

    // MARK: - Performance

    @ViewBuilder private var performance: some View {
        if let latest = series.last {
            Text(latest.value.formatted(.currency(code: "CAD").precision(.fractionLength(0))))
                .font(.title3.bold())
        }
        chart
        heading("RETURN")
        periodTable
        heading("CUSTOM RANGE")
        customRange
        monthlyReturns
        hitRates
        note("From your saved daily snapshots. Money you add or take out counts as a change too.")
    }

    private var chart: some View {
        Chart {
            ForEach(series, id: \.date) { point in
                if let date = Self.date(point.date) {
                    LineMark(x: .value("Date", date), y: .value("CAD", point.value))
                        .foregroundStyle(Color.gain)
                }
            }
        }
        .chartYScale(domain: .automatic(includesZero: false))
        .chartXAxis(.hidden)
        .chartYAxis {
            AxisMarks { value in
                AxisGridLine()
                AxisValueLabel {
                    if let amount = value.as(Double.self) {
                        Text(amount.formatted(.number.notation(.compactName)))
                    }
                }
            }
        }
        .frame(height: 80)
        .accessibilityLabel("Net worth by day")
    }

    private var periodTable: some View {
        Grid(alignment: .trailing, verticalSpacing: 4) {
            GridRow {
                Color.clear.gridCellUnsizedAxes([.horizontal, .vertical])
                Text("You")
                Text("S&P 500")
            }
            .foregroundStyle(.secondary)
            ForEach(Performance.periods(series, benchmark: bench, today: series.last?.date ?? ""), id: \.label) { period in
                GridRow {
                    Text(period.label).frame(maxWidth: .infinity, alignment: .leading)
                    percent(period.portfolio)
                    percent(period.sp500)
                }
            }
        }
        .font(.caption2.monospacedDigit())
    }

    @ViewBuilder private var customRange: some View {
        if let first = series.first.flatMap({ Self.date($0.date) }),
           let latest = series.last.flatMap({ Self.date($0.date) }),
           first <= latest {
            // The range covers the saved history unless the user picks other dates.
            let start = pickedStart ?? first
            let end = pickedEnd ?? latest
            DatePicker("Start date", selection: Binding(get: { start }, set: { pickedStart = $0 }),
                       in: first...latest, displayedComponents: .date)
            DatePicker("End date", selection: Binding(get: { end }, set: { pickedEnd = $0 }),
                       in: first...latest, displayedComponents: .date)
            let from = Self.dayFormatter().string(from: start)
            let to = Self.dayFormatter().string(from: end)
            if from < to {
                let you = Performance.change(series, from: from, to: to)?.percent
                let market = Performance.change(bench, from: from, to: to)?.percent
                Text("You \(Performance.percentText(you)), S&P 500 \(Performance.percentText(market))")
                    .font(.caption2.monospacedDigit())
            } else {
                note("The start date must be before the end date.")
            }
        }
    }

    /// Three months to a row: twelve across does not fit a watch.
    @ViewBuilder private var monthlyReturns: some View {
        let years = Performance.monthlyReturns(series)
        if !years.isEmpty {
            heading("MONTHLY RETURNS")
            ForEach(years, id: \.year) { row in
                Text(String(row.year)).font(.caption2.bold())
                LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 3), spacing: 4) {
                    ForEach(0..<12, id: \.self) { i in
                        VStack(spacing: 0) {
                            Text(Self.monthNames[i]).foregroundStyle(.secondary)
                            percent(row.months[i])
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                .font(.caption2.monospacedDigit())
            }
        }
    }

    @ViewBuilder private var hitRates: some View {
        let up = Performance.hitRate(series)
        let beat = bench.isEmpty ? nil : Performance.hitRate(series, benchmark: bench)
        if up != nil || beat != nil {
            heading("HIT RATE")
            if let up {
                Text("Up months: \(up.hits) of \(up.months) (\(Int((up.rate * 100).rounded()))%)")
                    .font(.caption2)
            }
            if let beat {
                Text("Beat the S&P 500: \(beat.hits) of \(beat.months) (\(Int((beat.rate * 100).rounded()))%)")
                    .font(.caption2)
            }
        }
    }

    // MARK: - Pieces

    private func heading(_ text: String) -> some View {
        Text(text)
            .font(.caption2)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func note(_ text: String) -> some View {
        Text(text).font(.caption2).foregroundStyle(.secondary)
    }

    private func percent(_ value: Double?) -> some View {
        Text(Performance.percentText(value))
            .foregroundStyle(value.map { $0 >= 0 ? Color.gain : Color.loss } ?? Color.secondary)
    }

    /// "2026-10-03" style days, read and written at local midnight.
    private static func dayFormatter() -> ISO8601DateFormatter {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withFullDate]
        formatter.timeZone = .current
        return formatter
    }

    private static func date(_ day: String) -> Date? {
        dayFormatter().date(from: String(day.prefix(10)))
    }
}

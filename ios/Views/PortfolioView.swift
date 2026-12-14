import Charts
import SwiftUI
import UIKit

private enum IncomeScenario: String, CaseIterable, Identifiable {
    case plus500 = "+$500"
    case plus1000 = "+$1000"
    case double = "x2 Income"

    var id: String { rawValue }

    var label: String { rawValue }

    var color: Color {
        switch self {
        case .plus500: return Palette.successGreen
        case .plus1000: return Palette.warningAmber
        case .double: return Palette.slate
        }
    }

    func adjustedIncome(_ base: Double) -> Double {
        switch self {
        case .plus500: return base + 500
        case .plus1000: return base + 1000
        case .double: return base * 2
        }
    }
}

enum HoldingSort: String, CaseIterable, Identifiable {
    case valueHighLow = "High to low"
    case valueLowHigh = "Low to high"
    case gainHighLow = "Gainers first"
    case gainLowHigh = "Losers first"
    case alphabetical = "Alphabetical"

    var id: String { rawValue }

    func sorted(_ holdings: [Portfolio.Holding]) -> [Portfolio.Holding] {
        switch self {
        case .valueHighLow: return holdings.sorted { $0.marketValue > $1.marketValue }
        case .valueLowHigh: return holdings.sorted { $0.marketValue < $1.marketValue }
        case .gainHighLow: return holdings.sorted { $0.gainLoss > $1.gainLoss }
        case .gainLowHigh: return holdings.sorted { $0.gainLoss < $1.gainLoss }
        case .alphabetical: return holdings.sorted { $0.symbol < $1.symbol }
        }
    }
}

let categoryColors: [String: Color] = [
    "housing": Palette.appleBlue,
    "food": Palette.successGreen,
    "transport": Palette.warningAmber,
    "transit": Palette.warningAmber,
    "utilities": Palette.slate,
    "entertainment": Palette.dangerRed,
    "health": Palette.paleBlue,
    "shopping": Palette.pink,
    "other": Palette.yellow,
    "insurance": Palette.brown,
    "subscriptions": Palette.sand,
    "apps": Palette.sand,
    "transfers": Palette.appleBlue.opacity(0.6),
    "inter_account": Palette.appleBlue.opacity(0.6),
    "etransfer_friends": Palette.appleBlue.opacity(0.4),
    "atm_withdrawals": Palette.appleBlue.opacity(0.25),
    "vape": Palette.warningAmber,
    "alcohol": Palette.slate,
    "liquor": Palette.slate,
    "starbucks": Palette.brown,
    "fitness": Palette.paleBlue,
    "uncategorized": Palette.overlay.opacity(0.25),
    "tech": Palette.appleBlue,
    "groceries": Palette.successGreen.opacity(0.7),
    "pharmacy": Palette.paleBlue.opacity(0.7),
    "coffee": Palette.brown.opacity(0.7),
]

struct PortfolioView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.scenePhase) private var scenePhase
    @State private var hasLoaded = false
    @State private var selectedSpendingMonth: String?
    @State private var lastHapticMonth: String?
    @State private var selectedSpendingX: CGFloat?
    @State private var activeScenarios: Set<IncomeScenario> = []
    @State private var expandedSpendingMonth: String?
    @State private var selectedStatementMonth: String?
    @State private var selectedCategory: String?
    @State private var isEditingDebt = false
    @State private var isEditingGoals = false
    @State private var editingDebtItems: [FinanceData.DebtItem] = []
    @State private var editingGoalItems: [FinanceData.Goal] = []
    @State private var showDebt = false
    // Tally payday data comes from appState.tallyPayment
    @State private var cachedPredictions: [(month: String, total: Double)] = []
    @State private var lastPredictionKey: String = ""
    @State private var showStatementManager = false
    @AppStorage("holdingSort") private var holdingSort: HoldingSort = .valueHighLow
    @State private var holdingFilter = "All"


    private var currencyCode: String {
        Locale.current.currency?.identifier ?? "USD"
    }

    private var spendingMonths: [FinanceData.SpendingMonth] {
        (appState.financeData?.spending ?? []).sorted { $0.sortKey < $1.sortKey }
    }

    private var spendingMonthsDescending: [FinanceData.SpendingMonth] {
        spendingMonths.reversed()
    }

    private var spendingForecast: SpendingForecast? {
        SpendingForecastBuilder.build(from: spendingMonths)
    }

    private var savingsForecast: SavingsForecast? {
        SavingsForecastBuilder.build(from: appState.statements)
    }

    private var selectedActualSpendingMonth: FinanceData.SpendingMonth? {
        guard let selectedSpendingMonth else { return nil }
        return spendingMonths.first { $0.month == selectedSpendingMonth }
    }

    private var selectedForecastPoint: SpendingForecast.Point? {
        guard let selectedSpendingMonth else { return nil }
        return spendingForecast?.points.first { $0.month == selectedSpendingMonth }
    }

    private var selectedSpendingValue: Double? {
        selectedActualSpendingMonth?.total ?? selectedForecastPoint?.median
    }

    private var resolvedPortfolio: Portfolio? {
        appState.portfolio ?? appState.financeData.map { Portfolio(financeData: $0, stocks: appState.stocks) }
    }

    private var changeColor: Color {
        guard let p = resolvedPortfolio else { return .secondary }
        return p.dayChange >= 0 ? Palette.successGreen : Palette.dangerRed
    }

    var body: some View {
        NavigationStack {
            Group {
                if !appState.isLoggedIn {
                    signInPrompt
                } else if resolvedPortfolio == nil && appState.financeData == nil {
                    if appState.financeDataLoaded {
                        // The load failed; a spinner here would spin forever.
                        ContentUnavailableView {
                            Label("Couldn't load your portfolio", systemImage: "wifi.exclamationmark")
                        } description: {
                            Text(appState.error ?? "Check your connection and try again.")
                        } actions: {
                            Button("Try Again") { Task { await appState.loadFinanceData() } }
                                .buttonStyle(.borderedProminent)
                        }
                    } else {
                        ProgressView()
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                } else {
                    ScrollView {
                        VStack(spacing: 12) {
                            // Compact header: balance + payday inline
                            compactHeader
                                .padding(.top, 8)

                            if (appState.financeData?.accounts ?? []).isEmpty, (resolvedPortfolio?.holdings ?? []).isEmpty, appState.statements.isEmpty {
                                FirstRunCard { showStatementManager = true }
                                    .padding(.horizontal)
                            }

                            if let accounts = appState.financeData?.accounts {
                                accountsBreakdown(accounts)
                            }

                            combinedSpendingCard

                            MoneyGlance(recurring: appState.recurring, cashflow: appState.cashflow, insights: appState.insights,
                                        income: EpiphanyAPI.shared.lastIncome,
                                        cash: (appState.financeData?.accounts ?? []).reduce(0) { $0 + ($1.cash ?? ($1.type == "investment" ? 0 : $1.balance)) })
                                .padding(.horizontal)

                            BillHistoryCard(recurring: appState.recurring)
                                .padding(.horizontal)


                            ReviewQueueCard()

                                .padding(.horizontal)

                            EarnedThisYearCard(statements: appState.statements)
                                .padding(.horizontal)
                            RecentActivityCard(statements: appState.statements, recurring: appState.recurring)
                                .padding(.horizontal)

                            if let portfolio = resolvedPortfolio, !portfolio.holdings.isEmpty {
                                holdingsContent(portfolio)
                            }

                            planningCard

                            if let goals = appState.financeData?.goals, !goals.isEmpty {
                                sectionCard("Goals") {
                                    ForEach(goals) { goal in
                                        GoalRow(goal: goal)
                                            .padding(.horizontal)
                                            .padding(.vertical, 10)
                                        if goal.id != goals.last?.id { Divider().padding(.horizontal) }
                                    }
                                }
                            }

                            subscriptionsSection

                            debtSection

                            Spacer(minLength: 24)
                        }
                        .padding(.bottom, 80)
                    }
                }
            }
            .navigationTitle("Portfolio")
        }
        .onAppear {
            guard !hasLoaded else { return }
            hasLoaded = true
            Task {
                async let financeLoad: Void = appState.loadFinanceData()
                async let statementsLoad: Void = appState.loadStatements()
                async let tallyLoad: Void = appState.loadTallyData()
                _ = await (financeLoad, statementsLoad, tallyLoad)
            }
        }
        .onChange(of: scenePhase) { _, newPhase in
            guard newPhase == .active, hasLoaded else { return }
            Task {
                try? await appState.refreshPortfolio()
            }
        }
        // ponytail: replaces pull-to-refresh. Polls every 60s while on screen.
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                guard scenePhase == .active, hasLoaded else { continue }
                try? await appState.refreshPortfolio()
            }
        }
        .onChange(of: appState.isLoggedIn) { _, isLoggedIn in
            guard isLoggedIn else { return }
            Task {
                if appState.financeData == nil {
                    await appState.loadFinanceData()
                }
                if appState.statements.isEmpty {
                    await appState.loadStatements()
                }
            }
        }
    }

    private var signInPrompt: some View {
        ContentUnavailableView {
            Label("Portfolio", systemImage: "briefcase")
        } description: {
            Text("Sign in to view your spending, holdings, and statements.")
        } actions: {
            Button("Sign In") {
                appState.showLogin = true
            }
            .buttonStyle(.borderedProminent)
            .tint(Palette.appleBlue)
        }
    }


    private func holdingsContent(_ portfolio: Portfolio) -> some View {
        VStack(spacing: 24) {
            AllocationDonut(slices: Allocation.slices(
                holdings: portfolio.holdings,
                cash: (appState.financeData?.accounts ?? []).reduce(0) { $0 + ($1.cash ?? ($1.type == "investment" ? 0 : $1.balance)) }
            ))
            .padding(.horizontal)
            SectorBars(holdings: portfolio.holdings)
                .padding(.horizontal)
            SectorBars(holdings: portfolio.holdings, title: "By Country", split: SectorHeat.byCountry)
                .padding(.horizontal)
            DividendCalendarCard(holdings: portfolio.holdings, stocks: appState.stocks)
                .padding(.horizontal)
            sectionCardWithAccessory("Holdings", accessory: {
                Menu {
                    Picker("Sort by", selection: $holdingSort) {
                        ForEach(HoldingSort.allCases) { option in
                            Text(option.rawValue).tag(option)
                        }
                    }
                } label: {
                    Label(holdingSort.rawValue, systemImage: "arrow.up.arrow.down")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Palette.appleBlue)
                }
            }) {
                if portfolio.holdings.isEmpty {
                    emptyState("No holdings in portfolio")
                } else {
                    if let line = appState.financeData?.brokerStatus?.line() {
                        Text(line)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal)
                            .padding(.top, 8)
                    }
                    if Allocation.filterNames(portfolio.holdings).count > 1 {
                        Picker("Show", selection: $holdingFilter) {
                            ForEach(Allocation.filterNames(portfolio.holdings), id: \.self) { Text($0).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        .padding(.horizontal)
                        .padding(.vertical, 8)
                    }
                    let sorted = holdingSort.sorted(portfolio.holdings).filter { Allocation.passes($0.symbol, holdingFilter) }
                    ForEach(sorted) { holding in
                        HoldingRow(holding: holding)
                            .padding(.horizontal)
                            .padding(.vertical, 10)
                        if holding.id != sorted.last?.id {
                            Divider().padding(.horizontal)
                        }
                    }
                    Allocation.gainRow(sorted)
                    Allocation.concentrationRow(sorted)
                    let dividends = Allocation.yearlyDividends(portfolio.holdings, stocks: appState.stocks)
                    if dividends > 0 {
                        Divider().padding(.horizontal)
                        HStack {
                            Text("Est. dividends")
                            Spacer()
                            Text("\(CurrencyFormatter.formatPrice(dividends)) a year").monospacedDigit()
                        }
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal)
                        .padding(.vertical, 10)
                    }
                }
            }
        }
    }


    /// "AMAZON.CA*2K3 ONLINE" -> "Amazon.ca". First word, trimmed of card noise.
    private func merchantName(_ description: String) -> String {
        let cleaned = description.replacingOccurrences(of: #"[*#][^\s]*|\d{3,}"#, with: "", options: .regularExpression)
        let first = cleaned.split(separator: " ").first.map(String.init) ?? "Other"
        return first.isEmpty ? "Other" : first.capitalized
    }

    private var averageMonthlySpending: Double {
        let months = spendingMonths
        if !months.isEmpty { return months.map(\.total).reduce(0, +) / Double(months.count) }
        // ponytail: KV spending is usually empty, so fall back to the same
        // statement-derived monthly totals the category pie uses.
        let byMonth = Dictionary(grouping: appState.statements.flatMap(\.transactions).filter { $0.amount < 0 }) { String($0.date.prefix(7)) }
        guard !byMonth.isEmpty else { return 0 }
        return byMonth.values.map { $0.reduce(0) { $0 + abs($1.amount) } }.reduce(0, +) / Double(byMonth.count)
    }

    private var budgetContent: some View {
        sectionCard("Budget") {
            if let budget = appState.financeData?.budget {
                // Paydays found in statements win; the typed figure stands in until one repeats.
                let paydays = CashProjection.monthlyPay(EpiphanyAPI.shared.lastIncome)
                let monthlyIncome = paydays > 0 ? paydays.rounded() : budget.totalMonthlyIncome
                let actualExpenses = averageMonthlySpending > 0 ? averageMonthlySpending : budget.totalMonthlyExpenses
                let surplus = monthlyIncome - actualExpenses

                VStack(alignment: .leading, spacing: 16) {
                    if let ring = BudgetRing.left(budget, month: spendingMonths.last) {
                        BudgetRingCard(left: ring)
                    }
                    budgetMetricRow(
                        title: "Monthly Income",
                        value: monthlyIncome,
                        progress: 1,
                        color: Palette.successGreen
                    )

                    let expenseProgress = monthlyIncome > 0
                        ? min(actualExpenses / monthlyIncome, 1)
                        : 0
                    budgetMetricRow(
                        title: "Avg Monthly Spending",
                        value: actualExpenses,
                        progress: expenseProgress,
                        color: Palette.dangerRed
                    )

                    budgetMetricRow(
                        title: "Monthly Surplus",
                        value: surplus,
                        progress: monthlyIncome > 0
                            ? max(min(surplus / monthlyIncome, 1), 0)
                            : 0,
                        color: surplus >= 0 ? Palette.successGreen : Palette.dangerRed
                    )

                    // Each linked line against last statement's spending: green under 90%, amber to 110%, red past it.
                    let lastMonth = appState.statements.compactMap(\.spendingMonth).max { $0.sortKey < $1.sortKey }
                    ForEach(budget.expenses) { line in
                        if let spent = line.spent(in: lastMonth) {
                            let ratio = spent / line.amount
                            budgetMetricRow(
                                title: "\(line.name) · \(lastMonth?.month ?? "") of \(CurrencyFormatter.formatPrice(line.amount))"
                                    + (line.perDayLeft(in: lastMonth).map { " · \(CurrencyFormatter.formatPrice($0.perDay)) a day for \($0.days) days" } ?? "")
                                    + (line.projected(in: lastMonth).map { " · on pace for \(CurrencyFormatter.formatPrice($0))" } ?? ""),
                                value: spent,
                                progress: min(ratio, 1),
                                color: ratio <= 0.9 ? Palette.successGreen : ratio <= 1.1 ? Palette.warningAmber : Palette.dangerRed,
                                pace: BudgetRing.pace(lastMonth)
                            )
                            if let plan = budget.coverPlan(for: line, in: lastMonth) {
                                Button("Cover \(CurrencyFormatter.formatPrice(plan.amount)) from \(budget.expenses[plan.from].name)") {
                                    appState.financeData?.budget?.moveMoney(from: plan.from, to: plan.to, amount: plan.amount)
                                    Task { await appState.saveFinanceData() }
                                }
                                .font(.caption.weight(.semibold))
                                .buttonStyle(.bordered)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                }
                .padding(.horizontal)
                .padding(.bottom, 12)
            } else {
                emptyState("No budget data available")
            }
        }
    }

    private var compactHeader: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                if let portfolio = resolvedPortfolio {
                    if appState.isLoggedIn { GreetingLine(total: portfolio.totalValue) }
                    // Full width (Joshua, 2026-10-30): as big as the row allows, shrinking for long totals.
                    Text(CurrencyFormatter.formatPrice(portfolio.totalValue))
                        .font(.system(size: 64, weight: .heavy))
                        .minimumScaleFactor(0.4)
                        .lineLimit(1)
                        .foregroundStyle(Palette.text)
                    // Holdings are already inside totalValue (investment balances
                    // fold them in); cash is the remainder, not the raw balance sum.
                    // The server converts USD holdings to CAD before it folds them into each balance, so
                    // the client's USD marketValue can't be subtracted from it. Use the server's cash and
                    // derive holdings as the rest of the (CAD) total.
                    let serverCash = appState.financeData?.accounts.compactMap(\.cash).reduce(0.0, +)
                    let holdingsTotal = serverCash.map { max(portfolio.totalValue - $0, 0) } ?? portfolio.holdings.reduce(0.0) { $0 + $1.marketValue }
                    let cashTotal = serverCash ?? max(portfolio.totalValue - holdingsTotal, 0)
                    if holdingsTotal > 0 {
                        Text("Cash \(CurrencyFormatter.formatPrice(cashTotal)) \u{00B7} Holdings \(CurrencyFormatter.formatPrice(holdingsTotal))")
                            .font(.caption2)
                            .foregroundStyle(Palette.textSecondary)
                    }
                    // A flat "+$0.00 (0.0%)" in green said nothing, so a no-change day hides it.
                    if abs(portfolio.dayChange) >= 0.005 {
                        HStack(spacing: 4) {
                            Text(CurrencyFormatter.formatSignedPrice(portfolio.dayChange))
                            Text(String(format: "(%.1f%%) today", portfolio.dayChangePercent))
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(changeColor)
                        if let vs = Allocation.vsMarket(portfolio.dayChangePercent, spy: appState.stocks.first { $0.symbol == "SPY" }?.changePercent) {
                            Text(vs).font(.caption2).foregroundStyle(Palette.textSecondary)
                        }
                    }
                    if let total = Allocation.unrealizedGain(portfolio.holdings) {
                        Text("\(CurrencyFormatter.formatSignedPrice(total.gain)) total")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(total.gain >= 0 ? Palette.successGreen : Palette.dangerRed)
                    }
                } else {
                    Text("Portfolio")
                        .font(.system(.largeTitle, weight: .heavy))
                        .foregroundStyle(Palette.text)
                }
            }
            Spacer()
            // Statement upload sat at the bottom of spending, and only once a month existed.
            Button("Upload Statement", systemImage: "doc.badge.plus") { showStatementManager = true }
                .labelStyle(.iconOnly)
                .font(.title3)
                .foregroundStyle(Palette.appleBlue)
            if let tally = appState.tallyPayment, let days = tally.daysUntilPayday {
                VStack(alignment: .trailing, spacing: 2) {
                    Image(systemName: "calendar.badge.clock")
                        .font(.title3)
                        .foregroundStyle(Palette.appleBlue)
                    Text("\(days)d")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(days <= 3 ? Palette.successGreen : .secondary)
                    if let amount = tally.paymentAmount {
                        Text(amount)
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(Palette.successGreen)
                    }
                }
            }
        }
        .padding(.horizontal)
    }

    private func accountsBreakdown(_ accounts: [FinanceData.Account]) -> some View {
        guard accounts.contains(where: { $0.balance >= 1.0 }) else { return AnyView(EmptyView()) }
        return AnyView(sectionCard("Accounts") {
            AccountGroupsList(accounts: accounts, holdings: appState.financeData?.holdings ?? [], stocks: appState.stocks)
                .padding(.horizontal, 12)
                .padding(.vertical, 16)
        })
    }

    private var combinedSpendingCard: some View {
        VStack(spacing: 16) {
            statementsChart

            if !spendingMonthsDescending.isEmpty {
                stackedCategoryChart(months: spendingMonths)
                    .padding(.horizontal)

                Button("Upload or Manage Statements", systemImage: "doc.badge.plus") {
                    showStatementManager = true
                }
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.appleBlue)
                .padding(.bottom, 4)
            }
        }
        .sheet(isPresented: $showStatementManager) {
            StatementManagerSheet(appState: appState)
        }
    }

    private var planningCard: some View {
        budgetContent
    }

    // ponytail: debt breakdown + the payment calendar aren't core to the
    // Portfolio glance, so they sit collapsed at the bottom instead of
    // interrupting balance -> accounts -> spending -> holdings.
    private var debtSection: some View {
        let debt = appState.financeData?.debt ?? []
        return DisclosureGroup("Debt", isExpanded: $showDebt) {
            debtBreakdownSection
                .padding(.top, 8)
            DebtPayoffCard(debt: debt)
                .padding(.top, 12)
            Button(debt.isEmpty ? "Add a Debt" : "Edit Debts", systemImage: debt.isEmpty ? "plus.circle" : "pencil") {
                editingDebtItems = debt
                isEditingDebt = true
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
        .font(.subheadline.weight(.semibold))
        .padding(.horizontal)
        .sheet(isPresented: $isEditingDebt) {
            DebtEditorSheet(items: $editingDebtItems) {
                appState.financeData?.debt = editingDebtItems
                Task { await appState.saveFinanceData() }
            }
        }
    }


    private var statementsChart: some View {
        let allTransactions = appState.statements.flatMap(\.transactions)
        let grouped = Dictionary(grouping: allTransactions) { String($0.date.prefix(7)) }
        let actuals = grouped
            .map { (month: $0.key, total: $0.value.filter { $0.amount < 0 }.reduce(0) { $0 + abs($1.amount) }, transactions: $0.value, predicted: false) }
            .sorted { $0.month < $1.month }

        // Monte Carlo: predict N months forward, cached to avoid re-rolling on drag
        let predictionKey = actuals.map(\.month).joined()
        let predictions: [(month: String, total: Double)]
        if predictionKey == lastPredictionKey && !cachedPredictions.isEmpty {
            predictions = cachedPredictions
        } else {
            let avgSpending = actuals.isEmpty ? 0 : actuals.map(\.total).reduce(0, +) / Double(actuals.count)
            let stdDev = actuals.count > 1
                ? sqrt(actuals.map { pow($0.total - avgSpending, 2) }.reduce(0, +) / Double(actuals.count - 1))
                : avgSpending * 0.15
            var newPredictions: [(month: String, total: Double)] = []
            if let lastMonth = actuals.last?.month, actuals.count >= 2 {
                let parts = lastMonth.split(separator: "-")
                if let year = Int(parts[0]), let mo = Int(parts[1]) {
                    // Use seeded random based on data hash for stability
                    var seed: UInt64 = 0x517cc1b727220a95
                    for c in predictionKey.utf8 { seed = seed &* 0x100000001b3 ^ UInt64(c) }
                    for i in 1...actuals.count {
                        let futureMonth = mo + i
                        let fYear = year + (futureMonth - 1) / 12
                        let fMo = ((futureMonth - 1) % 12) + 1
                        let label = String(format: "%04d-%02d", fYear, fMo)
                        seed = seed &* 6364136223846793005 &+ 1442695040888963407
                        let normalized = Double(seed >> 11) / Double(UInt64(1) << 53)
                        let noise = (normalized * 2 - 1) * stdDev
                        let predicted = max(avgSpending + noise, 0)
                        newPredictions.append((month: label, total: predicted))
                    }
                }
            }
            predictions = newPredictions
            // Defer state mutation to avoid "modifying state during view update"
            let key = predictionKey
            DispatchQueue.main.async {
                cachedPredictions = newPredictions
                lastPredictionKey = key
            }
        }
        let allData: [(month: String, total: Double, transactions: [Transaction], predicted: Bool)] =
            actuals + predictions.map { (month: $0.month, total: $0.total, transactions: [], predicted: true) }

        let selectedData = allData.first { $0.month == selectedStatementMonth }
        let displayTotal = selectedData?.total ?? actuals.last?.total
        let displayLabel: String
        if let selectedData {
            displayLabel = selectedData.predicted ? "\(selectedData.month) (forecast)" : selectedData.month
        } else {
            displayLabel = "this month"
        }

        let categorySource: (month: String, total: Double, transactions: [Transaction], predicted: Bool)?
        if let selected = selectedData, !selected.transactions.isEmpty {
            categorySource = selected
        } else {
            categorySource = actuals.last
        }
        let categoryTransactions = categorySource?.transactions ?? []
        // ponytail: nil category buckets by merchant instead of one fat "Other";
        // top 6 slices, the rest roll into Other.
        let ranked = Dictionary(grouping: categoryTransactions) { $0.category ?? merchantName($0.description) }
            .map { (name: $0.key, total: $0.value.reduce(0) { $0 + abs($1.amount) }) }
            .sorted { $0.total > $1.total }
        var baseCategories = Array(ranked.prefix(6))
        let rest = ranked.dropFirst(6).reduce(0) { $0 + $1.total }
        if rest > 0 { baseCategories.append((name: "Other", total: rest)) }

        // Scale category distribution to forecast total when a forecast month is selected
        let categories: [(name: String, total: Double)]
        if let selected = selectedData, selected.predicted, !baseCategories.isEmpty {
            let baseTotal = baseCategories.reduce(0) { $0 + $1.total }
            let scale = baseTotal > 0 ? selected.total / baseTotal : 1.0
            categories = baseCategories.map { (name: $0.name, total: $0.total * scale) }
        } else {
            categories = baseCategories
        }

        let monthNames = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

        let forecast = spendingForecast

        return VStack(alignment: .leading, spacing: 12) {
            Text("SPENDING")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .tracking(0.8)
                .padding(.horizontal)

            if actuals.isEmpty {
                emptyState("No transaction data")
            } else {
                TopSpendingBar(months: spendingMonths.reversed()).padding(.horizontal)
                SpendRaceCard(statements: appState.statements).padding(.horizontal)
                YearToDateCard(months: spendingMonths).padding(.horizontal)
                VStack(alignment: .leading, spacing: 4) {
                    if let total = displayTotal {
                        Text(total, format: .currency(code: currencyCode).precision(.fractionLength(0)))
                            .font(.system(.largeTitle, weight: .semibold).monospacedDigit())
                    }
                    Text(displayLabel)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    if let forecast {
                        Text("Next month: \(forecast.summary.expectedNextMonth, format: .currency(code: currencyCode).precision(.fractionLength(0))) (\(forecast.summary.rangeLow, format: .currency(code: currencyCode).precision(.fractionLength(0))) - \(forecast.summary.rangeHigh, format: .currency(code: currencyCode).precision(.fractionLength(0))))")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.horizontal)

                Chart {
                    ForEach(allData.filter { !$0.predicted }, id: \.month) { item in
                        AreaMark(x: .value("Month", item.month), y: .value("Amount", item.total))
                            .foregroundStyle(Palette.appleBlue.opacity(0.15))
                        LineMark(x: .value("Month", item.month), y: .value("Amount", item.total))
                            .foregroundStyle(Palette.appleBlue)
                            .lineStyle(StrokeStyle(lineWidth: 2))
                    }
                    ForEach(predictions, id: \.month) { item in
                        LineMark(x: .value("Month", item.month), y: .value("Forecast", item.total))
                            .foregroundStyle(Palette.appleBlue.opacity(0.4))
                            .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [6, 4]))
                            .interpolationMethod(.linear)
                    }
                    if let selected = selectedData {
                        RuleMark(x: .value("Month", selected.month))
                            .foregroundStyle(Palette.overlay.opacity(0.3))
                    }
                }
                .chartXAxis {
                    AxisMarks { value in
                        AxisValueLabel {
                            if let month = value.as(String.self), month.count >= 7, thinnedMonthLabels(allData.map(\.month)).contains(month) {
                                let monthNum = Int(month.suffix(2)) ?? 0
                                Text(monthNum > 0 && monthNum <= 12 ? monthNames[monthNum] : month)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                .chartYAxis {
                    AxisMarks(position: .leading) { value in
                        AxisGridLine()
                        AxisValueLabel {
                            if let amount = value.as(Double.self) {
                                Text(compactCurrency(amount))
                                    .font(.caption2)
                            }
                        }
                    }
                }
                .chartOverlay { proxy in
                    GeometryReader { geo in
                        if let plotFrame = proxy.plotFrame {
                            let frame = geo[plotFrame]
                            Rectangle().fill(.clear).contentShape(Rectangle())
                                .gesture(
                                    DragGesture(minimumDistance: 0)
                                        .onChanged { value in
                                            let x = value.location.x - frame.origin.x
                                            guard x >= 0, x <= frame.width,
                                                  let month: String = proxy.value(atX: x)
                                            else { return }
                                            if selectedStatementMonth != month {
                                                selectedStatementMonth = month
                                                Haptics.selection()
                                            }
                                        }
                                        .onEnded { _ in
                                            selectedStatementMonth = nil
                                        }
                                )
                        }
                    }
                }
                .frame(height: 200)
                .padding(.horizontal)

                if !categories.isEmpty {
                    Divider().padding(.horizontal)

                    TappablePieChart(
                        categories: Array(categories.prefix(5)),
                        selectedCategory: $selectedCategory
                    )
                    .frame(height: 200)
                    .padding(.horizontal)

                    let catTotal = categories.reduce(0.0) { $0 + $1.total }
                    VStack(spacing: 8) {
                        ForEach(categories.prefix(5), id: \.name) { cat in
                            let pct = catTotal > 0 ? cat.total / catTotal : 0
                            Button {
                                withAnimation(.spring(response: 0.35, dampingFraction: 0.7)) {
                                    selectedCategory = selectedCategory == cat.name ? nil : cat.name
                                }
                            } label: {
                                HStack(spacing: 8) {
                                    RoundedRectangle(cornerRadius: 3)
                                        .fill(categoryColors[cat.name.lowercased()] ?? Color.gray)
                                        .frame(width: 12, height: 12)
                                    Text(cat.name)
                                        .font(.caption)
                                        .foregroundStyle(selectedCategory == cat.name ? .primary : .secondary)
                                    Spacer()
                                    Text(String(format: "%.0f%%", pct * 100))
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                    Text(cat.total, format: .currency(code: currencyCode).precision(.fractionLength(0)))
                                        .font(.caption.weight(.semibold).monospacedDigit())
                                }
                            }
                            .buttonStyle(BounceButtonStyle())
                            .padding(.vertical, 4)
                            .padding(.horizontal, 8)
                            .background(selectedCategory == cat.name ? Palette.overlay.opacity(0.06) : .clear, in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                    .padding(.horizontal)
                }
            }
        }
        .padding(.vertical, 16)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal)
    }

    private func budgetMetricRow(title: String, value: Double, progress: Double, color: Color, pace: Double? = nil) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(title)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Palette.text)
                Spacer()
                Text(CurrencyFormatter.formatPrice(value))
                    .font(.subheadline.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(value < 0 ? Palette.dangerRed : Palette.text)
            }
            BudgetBar(progress: progress, color: color, pace: pace)
        }
    }

    private func sectionCardWithAccessory<Accessory: View, Content: View>(
        _ title: String,
        @ViewBuilder accessory: () -> Accessory,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(title.uppercased())
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Palette.textSecondary)
                    .tracking(0.8)
                Spacer()
                accessory()
            }
            .padding(.horizontal)
            .padding(.bottom, 10)
            content()
        }
        .padding(.vertical, 14)
        .background(
            RoundedRectangle(cornerRadius: 14)
                .fill(.ultraThinMaterial)
                .overlay(
                    RoundedRectangle(cornerRadius: 14)
                        .stroke(Palette.overlay.opacity(0.06), lineWidth: 1)
                )
        )
        .padding(.horizontal)
    }

    private func sectionCard<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if !title.isEmpty {
                Text(title.uppercased())
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Palette.textSecondary)
                    .tracking(0.8)
                    .padding(.horizontal)
                    .padding(.bottom, 10)
            }
            content()
        }
        .padding(.vertical, 14)
        .background(
            RoundedRectangle(cornerRadius: 14)
                .fill(.ultraThinMaterial)
                .overlay(
                    RoundedRectangle(cornerRadius: 14)
                        .stroke(Palette.overlay.opacity(0.06), lineWidth: 1)
                )
        )
        .padding(.horizontal)
    }

    private func emptyState(_ message: String) -> some View {
        Text(message)
            .font(.caption)
            .foregroundStyle(.secondary)
            .padding(.horizontal)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func spendingChart(
        months: [FinanceData.SpendingMonth],
        forecast: SpendingForecast?,
        monthlyIncome: Double? = nil
    ) -> some View {
        let yDomain = spendingChartDomain(months: months, forecast: forecast)
        let axisMonths = xAxisMonthLabels(months: months, forecast: forecast)

        return VStack(alignment: HorizontalAlignment.leading, spacing: 12) {
            Text("Spending & Savings Forecast")
                .font(.headline)

            if let forecast {
                VStack(alignment: HorizontalAlignment.leading, spacing: 6) {
                    Text(
                        "Next month expected: \(forecast.summary.expectedNextMonth, format: .currency(code: currencyCode))"
                    )
                    .font(.subheadline.weight(.semibold))

                    Text(
                        "Range: \(forecast.summary.rangeLow, format: .currency(code: currencyCode)) - \(forecast.summary.rangeHigh, format: .currency(code: currencyCode))"
                    )
                    .font(.caption)
                    .foregroundStyle(.secondary)

                    if let savings = savingsForecast {
                        HStack(spacing: 4) {
                            Circle()
                                .fill(Palette.warningAmber)
                                .frame(width: 6, height: 6)
                            Text("Avg savings: \(savings.avgMonthlySavings, format: .currency(code: currencyCode))/mo")
                                .font(.caption)
                                .foregroundStyle(Palette.warningAmber)
                        }
                    }
                }
            } else {
                Text("Add at least 3 months of reports to generate a forecast.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Chart {
                spendingActualMarks(months: months)
                spendingForecastMarks(forecast: forecast)
                savingsForecastMarks()
                spendingSelectionMark()
            }
            .frame(height: 220)
            .chartLegend(Visibility.hidden)
            .chartYScale(domain: yDomain)
            .chartXAxis {
                AxisMarks(position: .bottom) { value in
                    AxisGridLine()
                    AxisTick()
                    AxisValueLabel(centered: true) {
                        // Swift Charts ignores `values:` on a month-string axis, so every month got a label; only print the thinned ones.
                        if let month = value.as(String.self), axisMonths.contains(month) {
                            Text(shortMonthLabel(month))
                                .font(.caption2)
                        } else {
                            EmptyView()
                        }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading) { value in
                    AxisGridLine()
                    AxisTick()
                    AxisValueLabel {
                        if let amount = value.as(Double.self) {
                            Text(compactCurrency(amount))
                                .font(.caption2)
                        } else {
                            EmptyView()
                        }
                    }
                }
            }
            .chartPlotStyle { plot in
                plot
                    .background(Palette.overlay.opacity(0.03))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }
            .chartOverlay { proxy in
                spendingChartOverlay(proxy: proxy)
            }
        }
        .padding(Spacing.smPlus)
        .background(Palette.overlay.opacity(0.04), in: RoundedRectangle(cornerRadius: 16))
    }

    @ChartContentBuilder
    private func spendingActualMarks(months: [FinanceData.SpendingMonth]) -> some ChartContent {
        ForEach(months) { month in
            LineMark(
                x: .value("Month", month.month),
                y: .value("Actual", month.total)
            )
            .foregroundStyle(Palette.appleBlue)
            .lineStyle(StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))

            AreaMark(
                x: .value("Month", month.month),
                y: .value("Actual", month.total)
            )
            .foregroundStyle(
                LinearGradient(
                    colors: [Palette.appleBlue.opacity(0.28), .clear],
                    startPoint: UnitPoint.top,
                    endPoint: UnitPoint.bottom
                )
            )
        }
    }

    @ChartContentBuilder
    private func spendingForecastMarks(forecast: SpendingForecast?) -> some ChartContent {
        if let forecast {
            ForEach(forecast.points) { point in
                AreaMark(
                    x: .value("Month", point.month),
                    yStart: .value("Low", point.low),
                    yEnd: .value("High", point.high)
                )
                .foregroundStyle(Palette.successGreen.opacity(0.18))

                LineMark(
                    x: .value("Month", point.month),
                    y: .value("Median Forecast", point.median)
                )
                .foregroundStyle(Palette.successGreen)
                .lineStyle(StrokeStyle(lineWidth: 2, dash: [6, 4]))
                .interpolationMethod(.linear)
            }
        }
    }

    @ChartContentBuilder
    private func savingsForecastMarks() -> some ChartContent {
        if let forecast = savingsForecast {
            ForEach(forecast.points) { point in
                AreaMark(
                    x: .value("Month", point.month),
                    yStart: .value("Savings Low", max(0, point.low)),
                    yEnd: .value("Savings High", max(0, point.high))
                )
                .foregroundStyle(Palette.warningAmber.opacity(0.15))

                LineMark(
                    x: .value("Month", point.month),
                    y: .value("Savings Forecast", max(0, point.median))
                )
                .foregroundStyle(Palette.warningAmber)
                .lineStyle(StrokeStyle(lineWidth: 2, dash: [6, 4]))
                .interpolationMethod(.linear)
            }
        }
    }

    @ChartContentBuilder
    private func spendingSelectionMark() -> some ChartContent {
        if let selectedSpendingMonth {
            RuleMark(x: .value("Selected Month", selectedSpendingMonth))
                .foregroundStyle(Palette.overlay.opacity(0.35))
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
        }
    }

    private func spendingXAxisLabels(months: [String]) -> some View {
        HStack(alignment: .top) {
            ForEach(months, id: \.self) { month in
                Text(shortMonthLabel(month))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    .lineLimit(1)
            }
        }
        .padding(.top, 2)
    }

    private func spendingChartOverlay(proxy: ChartProxy) -> some View {
        GeometryReader { geometry in
            if let plotFrame = proxy.plotFrame {
                let frame = geometry[plotFrame]

                ZStack(alignment: .topLeading) {
                    Rectangle()
                        .fill(.clear)
                        .contentShape(Rectangle())
                        .gesture(scrubGesture(proxy: proxy, plotFrame: frame))
                        .onTapGesture {
                            clearSpendingSelection()
                        }

                    spendingTooltipOverlay(proxy: proxy, plotFrame: frame, geometryWidth: geometry.size.width)
                }
            } else {
                Color.clear
            }
        }
    }

    @ViewBuilder
    private func spendingTooltipOverlay(
        proxy: ChartProxy,
        plotFrame: CGRect,
        geometryWidth: CGFloat
    ) -> some View {
        if let month = selectedSpendingMonth,
           let value = selectedSpendingValue,
           let position = selectedTooltipPosition(
            proxy: proxy,
            plotFrame: plotFrame,
            geometryWidth: geometryWidth,
            value: value
           ) {
            spendingTooltip(month: month, value: value)
                .position(position)
        }
    }

    private func scrubGesture(proxy: ChartProxy, plotFrame: CGRect) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                let xPosition = value.location.x - plotFrame.origin.x

                guard xPosition >= 0,
                      xPosition <= plotFrame.width,
                      let month: String = proxy.value(atX: xPosition)
                else { return }

                updateSelectedSpendingMonth(month)
                selectedSpendingX = plotFrame.origin.x + xPosition
            }
            .onEnded { _ in
                lastHapticMonth = nil
            }
    }

    private func updateSelectedSpendingMonth(_ month: String) {
        guard selectedSpendingMonth != month else { return }
        selectedSpendingMonth = month

        guard lastHapticMonth != month else { return }
        let generator = UISelectionFeedbackGenerator()
        generator.selectionChanged()
        lastHapticMonth = month
    }

    private func clearSpendingSelection() {
        selectedSpendingMonth = nil
        selectedSpendingX = nil
        lastHapticMonth = nil
    }

    private func spendingTooltip(month: String, value: Double) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(month)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Palette.text.opacity(0.72))
            Text(value, format: .currency(code: currencyCode))
                .font(.caption.weight(.bold))
                .foregroundStyle(Palette.text)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
        .overlay {
            RoundedRectangle(cornerRadius: 12)
                .stroke(Palette.overlay.opacity(0.08), lineWidth: 1)
        }
    }

    private func selectedTooltipPosition(
        proxy: ChartProxy,
        plotFrame: CGRect,
        geometryWidth: CGFloat,
        value: Double
    ) -> CGPoint? {
        guard let plotY = proxy.position(forY: value) else { return nil }
        let xPosition = selectedSpendingX ?? (plotFrame.origin.x + plotFrame.width / 2)
        return CGPoint(
            x: min(max(xPosition, 88), geometryWidth - 88),
            y: max(plotFrame.origin.y + plotY - 34, 20)
        )
    }

    private var scenarioToggles: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Income Scenarios")
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack(spacing: 8) {
                ForEach(IncomeScenario.allCases) { scenario in
                    let isActive = activeScenarios.contains(scenario)
                    Button {
                        if isActive {
                            activeScenarios.remove(scenario)
                        } else {
                            activeScenarios.insert(scenario)
                        }
                    } label: {
                        Text(scenario.label)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(isActive ? Palette.bg : Palette.text.opacity(0.86))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(
                                Capsule()
                                    .fill(isActive ? scenario.color : Palette.overlay.opacity(0.08))
                            )
                    }
                    .buttonStyle(BounceButtonStyle())
                }
            }
        }
    }

    private func stackedCategoryChart(months: [FinanceData.SpendingMonth]) -> some View {
        return VStack(alignment: .leading, spacing: 12) {
            Text("Category Breakdown")
                .font(.headline)

            if months.isEmpty {
                Text("No data")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                Chart {
                    ForEach(months) { month in
                        ForEach(month.sortedCategories, id: \.key) { category in
                            BarMark(
                                x: .value("Month", month.month),
                                y: .value("Amount", category.value)
                            )
                            .foregroundStyle(by: .value("Category", category.key))
                        }
                    }
                }
                .chartForegroundStyleScale(mapping: { (cat: String) in
                    categoryColors[cat.lowercased()] ?? Color.gray
                })
                .chartLegend(position: .bottom, spacing: 8)
                .frame(height: 200)
                .chartPlotStyle { plot in
                    plot
                        .background(Palette.overlay.opacity(0.03))
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .chartXAxis {
                    AxisMarks(position: .bottom) { value in
                        AxisGridLine()
                        AxisTick()
                        AxisValueLabel(centered: true) {
                            if let month = value.as(String.self), thinnedMonthLabels(months.map(\.month)).contains(month) {
                                Text(shortMonthLabel(month))
                                    .font(.caption2)
                                    .fixedSize()
                            } else {
                                EmptyView()
                            }
                        }
                    }
                }
                .chartYAxis {
                    AxisMarks(position: .leading) { value in
                        AxisGridLine()
                        AxisTick()
                        AxisValueLabel {
                            if let amount = value.as(Double.self) {
                                Text(compactCurrency(amount))
                                    .font(.caption2)
                            } else {
                                EmptyView()
                            }
                        }
                    }
                }
            }
        }
        .padding(Spacing.smPlus)
        .background(Palette.overlay.opacity(0.04), in: RoundedRectangle(cornerRadius: 16))
    }


    private func spendingChartDomain(
        months: [FinanceData.SpendingMonth],
        forecast: SpendingForecast?
    ) -> ClosedRange<Double> {
        let actuals = months.map(\.total)
        let lows = forecast?.points.map(\.low) ?? []
        let medians = forecast?.points.map(\.median) ?? []
        let highs = forecast?.points.map(\.high) ?? []
        let combined = actuals + lows + medians + highs

        guard let minValue = combined.min(), let maxValue = combined.max() else {
            return -1000...5000
        }

        let coreUpper = max(
            actuals.max() ?? 0,
            (forecast?.summary.rangeHigh ?? 0) * 1.1
        )
        let lower = min(minValue, 0)
        let upper = max(coreUpper, maxValue * 0.75)
        let span = max(upper - lower, 1000)
        let padding = span * 0.12
        return (lower - padding)...(upper + padding)
    }

    private func compactCurrency(_ value: Double) -> String {
        let absValue = abs(value)
        let sign = value < 0 ? "-" : ""

        if absValue >= 1_000_000 {
            return "\(sign)$\(String(format: "%.1f", absValue / 1_000_000))M"
        }
        if absValue >= 1_000 {
            return "\(sign)$\(String(format: "%.0f", absValue / 1_000))K"
        }
        return "\(sign)$\(String(format: "%.0f", absValue))"
    }

    private func shortMonthLabel(_ label: String) -> String {
        let parts = label.split(separator: " ")
        guard let first = parts.first else { return label }
        return String(first.prefix(3))
    }

    private func xAxisMonthLabels(
        months: [FinanceData.SpendingMonth],
        forecast: SpendingForecast?
    ) -> [String] {
        let actualMonths = months.map(\.month)
        let forecastMonths = forecast?.points.map(\.month) ?? []
        return thinnedMonthLabels(actualMonths + forecastMonths)
    }

    // ponytail: labelling every month is what made the x-axis unreadable, at a
    // year of data the "Jan Feb Mar…" run collides into mush. Keep at most
    // MAX_X_LABELS evenly-spaced labels (always including the last one) so the
    // remaining ones have room to render horizontally. Bars are unaffected;
    // this only thins the axis labels.
    private func thinnedMonthLabels(_ months: [String]) -> [String] {
        let maxLabels = 6
        guard months.count > maxLabels else { return months }

        let stride = Int(ceil(Double(months.count) / Double(maxLabels)))
        return months.enumerated().compactMap { index, month in
            let isLast = index == months.count - 1
            return index.isMultiple(of: stride) || isLast ? month : nil
        }
    }

}

// MARK: - Income & Debt Sections

extension PortfolioView {
    @ViewBuilder
    var debtBreakdownSection: some View {
        let debt = appState.financeData?.debt ?? []
        if !debt.isEmpty {
            let totalDebt = debt.reduce(0.0) { $0 + $1.balance }
            let colors: [Color] = [Palette.dangerRed, Palette.warningAmber, Palette.yellow, Palette.slate, Palette.appleBlue]
            VStack(alignment: .leading, spacing: 10) {
                Text("DEBT BREAKDOWN")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Palette.textSecondary)
                    .tracking(1.0)
                ForEach(Array(debt.enumerated()), id: \.element.name) { i, item in
                    debtItemRow(item, pct: totalDebt > 0 ? item.balance / totalDebt : 0, color: colors[i % colors.count])
                }
            }
            .padding(.horizontal)
        }
    }

    @ViewBuilder
    func debtItemRow(_ item: FinanceData.DebtItem, pct: Double, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Text(item.name)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Palette.textSecondary)
                Spacer()
                Text("$\(Int(item.balance))")
                    .font(.caption.weight(.bold).monospacedDigit())
                    .foregroundStyle(color)
            }
            GeometryReader { geo in
                RoundedRectangle(cornerRadius: 4)
                    .fill(color)
                    .frame(width: geo.size.width * pct)
            }
            .frame(height: 8)
            .background(.ultraThinMaterial)
            .clipShape(RoundedRectangle(cornerRadius: 4))
        }
    }
}

// MARK: - Subscriptions Section

extension PortfolioView {
    @ViewBuilder
    var subscriptionsSection: some View {
        let subs = appState.financeData?.subscriptions ?? []
        let active = subs.filter { $0.active }
        let inactive = subs.filter { !$0.active }
        let found = appState.recurring
        if !found.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("FOUND IN YOUR STATEMENTS")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(Palette.textSecondary)
                        .tracking(1.0)
                    Spacer()
                    Text("\(CurrencyFormatter.formatPrice(found.map(\.monthlyAmount).reduce(0, +)))/mo")
                        .font(.caption2.weight(.semibold).monospacedDigit())
                        .foregroundStyle(Palette.textSecondary)
                }
                ForEach(found) { charge in
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(charge.merchant.capitalized)
                                .font(.subheadline.weight(.semibold))
                            Text(recurringDetail(charge))
                                .font(.caption)
                                .foregroundStyle(Palette.textSecondary)
                        }
                        Spacer()
                        Text(CurrencyFormatter.formatPrice(charge.amount))
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                    }
                }
            }
            .padding(.horizontal)
        }
        StoppedBillsList(stopped: EpiphanyAPI.shared.lastStopped)
            .padding(.horizontal)
        if !subs.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                // Totals stay per currency: adding US$ to CAD gave a number that was neither.
                let monthlyTotal = active.filter { $0.currency != "USD" }.compactMap { $0.amount }.reduce(0, +)
                let usdTotal = active.filter { $0.currency == "USD" }.compactMap { $0.amount }.reduce(0, +)
                HStack {
                    Text("SUBSCRIPTIONS")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(Palette.textSecondary)
                        .tracking(1.0)
                    Spacer()
                    Text((usdTotal > 0 ? "US\(CurrencyFormatter.formatPrice(usdTotal)) + " : "") + "\(CurrencyFormatter.formatPrice(monthlyTotal))/mo")
                        .font(.caption2.weight(.semibold).monospacedDigit())
                        .foregroundStyle(Palette.textSecondary)
                }
                ForEach(active) { sub in
                    subscriptionRow(sub)
                }
                if !inactive.isEmpty {
                    Text("INACTIVE")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(Palette.textSecondary)
                        .tracking(1.0)
                        .padding(.top, 4)
                    ForEach(inactive) { sub in
                        subscriptionRow(sub)
                            .opacity(0.45)
                    }
                }
            }
            .padding(.horizontal)
        }
    }

    func recurringDetail(_ charge: RecurringCharge) -> String {
        var parts = [charge.cadence]
        // Statements lag, so roll nextDate forward by cadence to the next one still to come.
        if let date = CashProjection.billsByMonth([charge], days: 400).first?.items.first?.date {
            parts.append("next " + date.formatted(.dateTime.month(.abbreviated).day()))
        }
        if charge.priceDelta != 0 {
            parts.append((charge.priceDelta > 0 ? "up " : "down ") + CurrencyFormatter.formatPrice(abs(charge.priceDelta)))
        }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder
    func subscriptionRow(_ sub: FinanceData.Subscription) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(sub.name)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                Text(sub.provider + (sub.renewDay.map { " · renews \($0)th" } ?? ""))
                    .font(.caption)
                    .foregroundStyle(Palette.textSecondary)
            }
            Spacer()
            if let amount = sub.amount {
                Text((sub.currency == "USD" ? "US" : "") + CurrencyFormatter.formatPrice(amount))
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(.primary)
            } else if let note = sub.note {
                Text(note)
                    .font(.caption)
                    .foregroundStyle(Palette.warningAmber)
            }
        }
        .padding(Spacing.sm)
        .background(.ultraThinMaterial)
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }
}


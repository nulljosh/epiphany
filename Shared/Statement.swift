import Foundation

struct Statement: Codable, Identifiable {
    let recordId: String?
    let filename: String
    let transactions: [Transaction]
    let spendingMonth: FinanceData.SpendingMonth?

    /// "2026-10", from the server. Nil when neither the rows nor the file name say.
    var period: String? = nil

    var id: String { recordId ?? filename }

    /// What statement lists sort by, newest first.
    var sortPeriod: String { period ?? spendingMonth?.sortKey ?? "" }

    /// "October 2026", for statement lists.
    var monthTitle: String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM"
        guard let date = formatter.date(from: sortPeriod) else { return spendingMonth?.month ?? filename }
        formatter.dateFormat = "MMMM yyyy"
        return formatter.string(from: date)
    }

    private enum CodingKeys: String, CodingKey {
        case recordId = "id"
        case filename
        case transactions
        case spendingMonth
        case period
    }

    init(recordId: String? = nil, filename: String, transactions: [Transaction], spendingMonth: FinanceData.SpendingMonth? = nil) {
        self.recordId = recordId
        self.filename = filename
        self.transactions = transactions
        self.spendingMonth = spendingMonth
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        recordId = try container.decodeIfPresent(String.self, forKey: .recordId)
        filename = try container.decodeIfPresent(String.self, forKey: .filename) ?? "Statement"
        transactions = try container.decodeIfPresent([Transaction].self, forKey: .transactions) ?? []
        spendingMonth = try container.decodeIfPresent(FinanceData.SpendingMonth.self, forKey: .spendingMonth)
        period = try container.decodeIfPresent(String.self, forKey: .period)
    }
}

struct Transaction: Codable, Identifiable {
    let date: String
    let description: String
    let amount: Double
    let balance: Double?
    let category: String?
    /// Waved through the review queue without a category ("Mark all reviewed").
    var reviewed: Bool? = nil

    var id: String {
        "\(date)|\(description)|\(amount)"
    }

    private enum CodingKeys: String, CodingKey {
        case date
        case description
        case amount
        case balance
        case category
        case reviewed
    }

    init(date: String, description: String, amount: Double, balance: Double? = nil, category: String? = nil) {
        self.date = date
        self.description = description
        self.amount = amount
        self.balance = balance
        self.category = category
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        date = try container.decodeIfPresent(String.self, forKey: .date) ?? ""
        description = try container.decodeIfPresent(String.self, forKey: .description) ?? ""
        amount = try container.decodeIfPresent(Double.self, forKey: .amount) ?? 0
        balance = try container.decodeIfPresent(Double.self, forKey: .balance)
        category = try container.decodeIfPresent(String.self, forKey: .category)
        reviewed = try container.decodeIfPresent(Bool.self, forKey: .reviewed)
    }

    /// In the review queue: nothing categorized it and nobody waved it through. Mirrors needsReview on the server.
    var needsReview: Bool { category == "uncategorized" && reviewed != true } // nil is a deposit, payment or transfer, not spending
}

extension FinanceData {
    /// Spending months and an average monthly budget from uploaded statements, filling only what
    /// the account lacks. Nil when there are no transactions, so the caller keeps what it has.
    static func merging(_ current: FinanceData?, statements: [Statement]) -> FinanceData? {
        let all = statements.flatMap(\.transactions)
        guard !all.isEmpty else { return nil }
        let months = statements.compactMap(\.spendingMonth)
        let income = all.filter { $0.amount > 0 }.reduce(0) { $0 + $1.amount }
        let expenses = all.filter { $0.amount < 0 }.reduce(0) { $0 + abs($1.amount) }
        let monthCount = max(Double(Set(all.map { String($0.date.prefix(7)) }).count), 1)
        let budget = Budget(
            income: [Budget.BudgetLine(name: "Monthly Income", amount: income / monthCount, frequency: "monthly", note: nil)],
            expenses: [Budget.BudgetLine(name: "Monthly Expenses", amount: expenses / monthCount, frequency: "monthly", note: nil)]
        )
        guard var data = current else { return FinanceData(budget: budget, spending: months) }
        if data.spending.isEmpty { data.spending = months }
        if data.budget == nil { data.budget = budget }
        return data
    }
}

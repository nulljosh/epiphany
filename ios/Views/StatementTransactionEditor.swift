import Charts
import SwiftUI

private let editableCategories = [
    "food", "groceries", "coffee", "pharmacy", "shopping", "tech", "apps",
    "transit", "gas", "pets", "laundry",
    "fitness", "entertainment", "auto", "services", "transfers", "vape",
    "alcohol", "cannabis", "housing", "utilities", "health", "insurance",
    "subscriptions", "other", "uncategorized",
].sorted()

struct StatementTransactionsView: View {
    let statement: Statement
    var onUpdate: ([Statement]) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var transactions: [Transaction]
    @State private var editingTransaction: Transaction?
    @State private var isSaving = false
    @State private var error: String?

    init(statement: Statement, onUpdate: @escaping ([Statement]) -> Void) {
        self.statement = statement
        self.onUpdate = onUpdate
        _transactions = State(initialValue: statement.transactions)
    }

    var body: some View {
        NavigationStack {
            List(transactions) { txn in
                Button {
                    editingTransaction = txn
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(txn.description)
                                .font(.body)
                                .foregroundStyle(.primary)
                                .lineLimit(1)
                            Text(txn.category ?? "uncategorized")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(txn.amount, format: .currency(code: Locale.current.currency?.identifier ?? "USD"))
                            .font(.body.weight(.medium))
                            .monospacedDigit()
                            .foregroundStyle(.primary)
                    }
                }
            }
            .navigationTitle(statement.spendingMonth?.month ?? "Transactions")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Done") { dismiss() }
                }
            }
            .overlay {
                if isSaving {
                    ProgressView()
                }
            }
            .alert("Error", isPresented: .constant(error != nil), actions: {
                Button("OK") { error = nil }
            }, message: {
                if let error { Text(error) }
            })
            .sheet(item: $editingTransaction) { txn in
                NavigationStack {
                    List(editableCategories, id: \.self) { category in
                        Button {
                            Task { await updateCategory(for: txn, category: category) }
                        } label: {
                            HStack {
                                Text(category.capitalized)
                                    .foregroundStyle(.primary)
                                Spacer()
                                if txn.category == category {
                                    Image(systemName: "checkmark")
                                        .foregroundStyle(.tint)
                                }
                            }
                        }
                    }
                    .navigationTitle("Category")
                    .navigationBarTitleDisplayMode(.inline)
                }
                .presentationDetents([.medium, .large])
            }
        }
    }

    private func updateCategory(for txn: Transaction, category: String) async {
        editingTransaction = nil
        isSaving = true
        defer { isSaving = false }
        do {
            let updatedStatements = try await EpiphanyAPI.shared.editStatementTransaction(
                id: statement.id,
                transactionId: txn.id,
                category: category
            )
            if let updated = updatedStatements.first(where: { $0.id == statement.id }) {
                transactions = updated.transactions
            }
            onUpdate(updatedStatements)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

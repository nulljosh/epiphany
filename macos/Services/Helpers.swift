import SwiftUI
import Security

// MARK: - Portfolio Palette

enum Palette {
    static let bgLight = Color(hex: "fafafa")
    static let bgDark = Color(hex: "111111")
    static let textLight = Color(hex: "000000")
    static let textDark = Color(hex: "e8e8e8")
    static let textSecondary = Color.secondary

    // Semantic
    static let appleBlue = Color(hex: "0071e3")
    static let successGreen = Color(hex: "34c759")
    static let dangerRed = Color(hex: "ff3b30")
    static let warningAmber = Color(hex: "ff9f0a")
    static let warningAmberAlt = Color(hex: "f5a623")

    // Category
    // No teal/cyan/purple/indigo anywhere, standing house rule. Categorical
    // slots stay distinguishable via hue + lightness within the allowed space
    // (warm, green, blue, pink, neutral). Kept in sync with ios/Helpers/Helpers.swift.
    static let slate = Color(hex: "8CA0B3")
    static let paleBlue = Color(hex: "7FB2FF")
    static let paleBlueAlt = Color(hex: "5C9BE6")
    static let pink = Color(hex: "FF375F")
    static let yellow = Color(hex: "FFD60A")
    static let brown = Color(hex: "AC8E68")
    static let sand = Color(hex: "C2A878")

    // Accent
    static let slateDeep = Color(hex: "6E829A")
    static let chartBlue = Color(hex: "32ade6")
    static let linkBlue = Color(hex: "0a84ff")
    static let mapBlue = Color(hex: "4da3ff")
}

extension Color {
    init(hex: String) {
        let scanner = Scanner(string: hex)
        var rgb: UInt64 = 0
        scanner.scanHexInt64(&rgb)
        self.init(
            red: Double((rgb >> 16) & 0xFF) / 255,
            green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255
        )
    }
}

// MARK: - Currency Formatting

enum CurrencyFormatter {
    static func formatAbbreviated(_ value: Double) -> String {
        if value >= 1_000_000_000_000 { return String(format: "$%.2fT", value / 1_000_000_000_000) }
        if value >= 1_000_000_000 { return String(format: "$%.2fB", value / 1_000_000_000) }
        if value >= 1_000_000 { return String(format: "$%.2fM", value / 1_000_000) }
        if value >= 1_000 { return String(format: "$%.1fK", value / 1_000) }
        if value >= 1 { return String(format: "$%.2f", value) }
        return String(format: "$%.4f", value)
    }

    /// Dollars with thousands separators, the way the web app shows them: $1,234.56. Fixed to en_US so it
    /// reads "$", not "US$", on a Canadian phone.
    static func formatPrice(_ value: Double, decimals: Int = 2) -> String {
        (value < 0 ? "-$" : "$") + abs(value).formatted(.number.precision(.fractionLength(decimals)).locale(Locale(identifier: "en_US")))
    }

    /// A change in dollars with its sign in front: +$1,234.56 or -$1,234.56.
    static func formatSignedPrice(_ value: Double) -> String {
        (value >= 0 ? "+" : "-") + formatPrice(abs(value))
    }

    /// A share count with separators and no trailing zeros: 52,000 or 0.1234.
    static func formatShares(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...4)).locale(Locale(identifier: "en_US")))
    }
}

// MARK: - Keychain

enum KeychainHelper {
    private static let service = "com.heyitsmejosh.monica"
    static let savedEmailKey = "monica_saved_email"

    static func save(account: String, password: String) {
        let data = Data(password.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
        var addQuery = query
        addQuery[kSecValueData as String] = data
        SecItemAdd(addQuery as CFDictionary, nil)
    }

    static func load(account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
    }
}

/// Parses "10.50", "10,50" or "1,234.50". A lone comma is a decimal separator.
func parseAmount(_ raw: String) -> Double? {
    var s = raw.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: " ", with: "")
    if s.contains(".") { s = s.replacingOccurrences(of: ",", with: "") } else { s = s.replacingOccurrences(of: ",", with: ".") }
    return Double(s)
}

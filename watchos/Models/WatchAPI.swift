import Foundation

final class WatchAPI: @unchecked Sendable {
    static let shared = WatchAPI()

    private let baseURL = "https://epiphany.jaybulb.com"
    private let session: URLSession
    private let decoder = JSONDecoder()
    private let defaults = UserDefaults(suiteName: "group.com.heyitsmejosh.epiphany")

    private init() {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 10
        config.timeoutIntervalForResource = 15
        // Lets the server tell this paid app from a browser (see server/api/gates.js).
        config.httpAdditionalHeaders = ["X-Epiphany-Client": "watchos"]
        session = URLSession(configuration: config)
    }

    // MARK: - Stocks (free endpoint)

    func fetchStocks() async throws -> [WatchStock] {
        let data = try await fetch("/api/stocks-free")
        let stocks = try decoder.decode([WatchStock].self, from: data)
        cache(data, forKey: "stocks")
        return stocks
    }

    /// One quote for any symbol, for the complication.
    func fetchQuote(symbol: String) async throws -> WatchStock? {
        let encoded = symbol.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? symbol
        let data = try await fetch("/api/stocks-free?symbols=\(encoded)")
        return try decoder.decode([WatchStock].self, from: data).first
    }

    func cachedStocks() -> [WatchStock]? {
        guard let data = defaults?.data(forKey: "cache_stocks") else { return nil }
        return try? decoder.decode([WatchStock].self, from: data)
    }

    // MARK: - Commodities

    func fetchCommodities() async throws -> [WatchCommodity] {
        let data = try await fetch("/api/commodities")
        let decoded = try decoder.decode([String: CommodityResponse].self, from: data)
        let commodities = decoded
            .map { WatchCommodity(name: $0.key.capitalized, price: $0.value.price, change: $0.value.change, changePercent: $0.value.changePercent) }
            .sorted { $0.name < $1.name }
        cache(data, forKey: "commodities")
        return commodities
    }

    func cachedCommodities() -> [WatchCommodity]? {
        guard let data = defaults?.data(forKey: "cache_commodities") else { return nil }
        let decoded = try? decoder.decode([String: CommodityResponse].self, from: data)
        return decoded?
            .map { WatchCommodity(name: $0.key.capitalized, price: $0.value.price, change: $0.value.change, changePercent: $0.value.changePercent) }
            .sorted { $0.name < $1.name }
    }

    // MARK: - Crypto

    func fetchCrypto() async throws -> [WatchCrypto] {
        let data = try await fetch("/api/prices")
        let decoded = try decoder.decode([String: CryptoResponse].self, from: data)
        let crypto = decoded
            .map { WatchCrypto(symbol: $0.key.uppercased(), spot: $0.value.spot, chgPct: $0.value.chgPct) }
            .sorted { $0.symbol < $1.symbol }
        cache(data, forKey: "crypto")
        return crypto
    }

    func cachedCrypto() -> [WatchCrypto]? {
        guard let data = defaults?.data(forKey: "cache_crypto") else { return nil }
        let decoded = try? decoder.decode([String: CryptoResponse].self, from: data)
        return decoded?
            .map { WatchCrypto(symbol: $0.key.uppercased(), spot: $0.value.spot, chgPct: $0.value.chgPct) }
            .sorted { $0.symbol < $1.symbol }
    }

    // MARK: - Account

    /// Signs in with email and password. The server answers with a session cookie, which the system keeps between launches.
    func login(email: String, password: String) async throws {
        _ = try await fetch("/api/auth?action=login", body: ["email": email, "password": password])
    }

    func logout() async {
        _ = try? await fetch("/api/auth?action=logout", body: [:])
        // Forget the session here too, in case the server could not be reached.
        let storage = HTTPCookieStorage.shared
        for cookie in storage.cookies ?? [] where cookie.name == "epiphany_session" {
            storage.deleteCookie(cookie)
        }
    }

    // MARK: - Performance

    /// The daily snapshots, as sent. Throws `.userAuthenticationRequired` when signed out.
    func fetchNetWorthHistory() async throws -> Data {
        try await fetch("/api/portfolio/history?limit=365")
    }

    func fetchSP500History() async throws -> [WatchClose] {
        let data = try await fetch("/api/history?symbol=Us500&range=2y&interval=1d")
        return try decoder.decode(WatchPriceHistory.self, from: data).history
    }

    // MARK: - Internal

    /// GET, or POST when there is a body.
    private func fetch(_ path: String, body: [String: String]? = nil) async throws -> Data {
        guard let url = URL(string: baseURL + path) else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url)
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw URLError(.badServerResponse)
        }
        if http.statusCode == 401 { throw URLError(.userAuthenticationRequired) }
        guard 200..<300 ~= http.statusCode else {
            throw URLError(.badServerResponse)
        }
        return data
    }

    private func cache(_ data: Data, forKey key: String) {
        defaults?.set(data, forKey: "cache_\(key)")
        defaults?.set(Date().timeIntervalSince1970, forKey: "cache_\(key)_time")
    }
}

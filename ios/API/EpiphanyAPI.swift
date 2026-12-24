import Foundation

enum APIError: LocalizedError {
    case invalidURL
    case httpError(Int, String)
    case decodingError(String)
    case unauthorized
    case networkError(String)

    var errorDescription: String? {
        switch self {
        case .invalidURL:
            return "Invalid URL"
        case .httpError(let code, let message):
            if code == 503 { return "Server temporarily unavailable. Please try again." }
            if code == 429 { return message }
            return message
        case .decodingError(let detail):
            return "Decode error: \(detail)"
        case .unauthorized:
            return "Not authenticated"
        case .networkError(let detail):
            return "Network error: \(detail)"
        }
    }
}

@MainActor
protocol AuthAPI {
    func login(email: String, password: String) async throws -> User
    func register(email: String, password: String) async throws -> User
    func changeEmail(newEmail: String, password: String) async throws -> User
    func changeName(name: String) async throws -> User
    func changePassword(currentPassword: String, newPassword: String) async throws
}

@MainActor
final class EpiphanyAPI: @unchecked Sendable, AuthAPI {
    static let shared = EpiphanyAPI()

    private let baseURL = "https://epiphany.jaybulb.com"
    private let session: URLSession
    private let newsSession: URLSession
    private let decoder: JSONDecoder

    // Simple time-based cache
    private var cache: [String: (data: Any, time: Date)] = [:]
    private let cacheTTL: TimeInterval = 120 // 2 minutes

    private func cached<T>(_ key: String, ttl: TimeInterval? = nil) -> T? {
        guard let entry = cache[key],
              Date().timeIntervalSince(entry.time) < (ttl ?? cacheTTL),
              let value = entry.data as? T else { return nil }
        return value
    }

    private func setCache<T>(_ key: String, _ value: T) {
        cache[key] = (data: value, time: Date())
    }

    private init() {
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpCookieAcceptPolicy = .always
        config.httpShouldSetCookies = true
        // Lets the server tell this paid app from a browser (see server/api/gates.js).
        config.httpAdditionalHeaders = ["X-Epiphany-Client": "ios"]
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 30
        session = URLSession(configuration: config)
        // News already has server fallbacks; bound the entire transfer.
        config.timeoutIntervalForRequest = 12
        config.timeoutIntervalForResource = 12
        newsSession = URLSession(configuration: config)
        decoder = JSONDecoder()
    }

    // MARK: - Auth

    func login(email: String, password: String) async throws -> User {
        try await authRequest(action: "login", email: email, password: password)
    }

    func register(email: String, password: String) async throws -> User {
        try await authRequest(action: "register", email: email, password: password)
    }

    private func authRequest(action: String, email: String, password: String) async throws -> User {
        let url = try makeURL("/api/auth", query: ["action": action])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["email": email, "password": password])

        let data = try await perform(request)
        let wrapper = try decode(AuthResponse.self, from: data)
        guard let user = wrapper.user else {
            throw APIError.decodingError("No user in auth response")
        }
        return user
    }

    func forgotPassword(email: String) async throws {
        let url = try makeURL("/api/auth", query: ["action": "forgot-password"])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["email": email])
        _ = try await perform(request)
    }

    func logout() async throws {
        let url = try makeURL("/api/auth", query: ["action": "logout"])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        _ = try await perform(request)
    }

    func me() async throws -> User {
        let url = try makeURL("/api/auth", query: ["action": "me"])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let wrapper = try decode(AuthResponse.self, from: data)
        guard wrapper.authenticated == true, let user = wrapper.user else {
            throw APIError.unauthorized
        }
        return user
    }

    // MARK: - Social sign-in

    func signInWithApple(identityToken: String, nonce: String, fullName: String?) async throws -> User {
        let url = try makeURL("/api/auth", query: ["action": "signin-apple"])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var body = ["identityToken": identityToken, "nonce": nonce]
        if let fullName { body["fullName"] = fullName }
        request.httpBody = try JSONEncoder().encode(body)

        let data = try await perform(request)
        guard let user = try decode(AuthResponse.self, from: data).user else {
            throw APIError.decodingError("No user in auth response")
        }
        return user
    }

    var googleSignInURL: URL {
        URL(string: baseURL + "/api/auth?action=google&native=1")!
    }

    var facebookSignInURL: URL {
        URL(string: baseURL + "/api/auth?action=facebook&native=1")!
    }

    /// False until the server has its Facebook keys, and when it can't be reached.
    func facebookSignInAvailable() async -> Bool {
        guard let url = try? makeURL("/api/auth", query: ["action": "providers"]),
              let data = try? await perform(URLRequest(url: url)),
              let providers = try? decode([String: Bool].self, from: data) else { return false }
        return providers["facebook"] ?? false
    }

    /// Google and Facebook sign-in end in a web session that hands back a session token.
    /// Store it as the cookie every other request already sends.
    func adoptSession(token: String) async throws -> User {
        guard let host = URL(string: baseURL)?.host,
              let cookie = HTTPCookie(properties: [
                  .domain: host, .path: "/", .name: "epiphany_session", .value: token,
                  .secure: "TRUE", .expires: Date().addingTimeInterval(30 * 24 * 60 * 60),
              ]) else { throw APIError.unauthorized }
        HTTPCookieStorage.shared.setCookie(cookie)
        return try await me()
    }

    func changeEmail(newEmail: String, password: String) async throws -> User {
        let response: AuthActionResponse = try await postAuthAction(
            "change-email",
            body: ["newEmail": newEmail, "password": password]
        )
        guard let user = response.user else {
            throw APIError.decodingError("No user in change-email response")
        }
        return user
    }

    func changePassword(currentPassword: String, newPassword: String) async throws {
        let _: AuthActionResponse = try await postAuthAction(
            "change-password",
            body: ["currentPassword": currentPassword, "newPassword": newPassword]
        )
    }

    func changeName(name: String) async throws -> User {
        let response: AuthActionResponse = try await postAuthAction(
            "change-name",
            body: ["name": name]
        )
        guard let user = response.user else {
            throw APIError.decodingError("No user in change-name response")
        }
        return user
    }

    func deleteAccount(password: String) async throws {
        let _: AuthActionResponse = try await postAuthAction(
            "delete-account",
            body: ["password": password]
        )
    }

    /// Hands an App Store purchase to the server, which checks it with Apple and puts Pro on this account.
    func claimPurchase(_ body: [String: String]) async throws {
        var request = URLRequest(url: try makeURL("/api/iap"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(body)
        _ = try await perform(request)
    }

    private func postAuthAction<T: Decodable>(_ action: String, body: [String: String]) async throws -> T {
        let url = try makeURL("/api/auth", query: ["action": action])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(body)
        let data = try await perform(request)
        return try decode(T.self, from: data)
    }

    // MARK: - Market Data

    func fetchStocks() async throws -> [Stock] {
        let url = try makeURL("/api/stocks")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let stocks = try decode([Stock].self, from: data)
        if !stocks.isEmpty { saveMarketCache("stocks", data) }
        return stocks
    }

    // Instant open: the last good market payloads live in Caches and show at launch
    // while the network catches up, like Apple Stocks.
    private func marketCacheURL(_ name: String) -> URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appendingPathComponent("market-\(name).json")
    }

    private func saveMarketCache(_ name: String, _ data: Data) {
        guard let url = marketCacheURL(name) else { return }
        try? data.write(to: url, options: .atomic)
    }

    private func loadMarketCache(_ name: String) -> Data? {
        marketCacheURL(name).flatMap { try? Data(contentsOf: $0) }
    }

    func cachedStocks() -> [Stock] {
        loadMarketCache("stocks").flatMap { try? decode([Stock].self, from: $0) } ?? []
    }

    func cachedCommodities() -> [CommodityData] {
        loadMarketCache("commodities").flatMap { try? parseCommodities($0) } ?? []
    }

    func cachedCrypto() -> [CryptoData] {
        loadMarketCache("crypto").flatMap { try? parseCrypto($0) } ?? []
    }

    struct SymbolSearchResult: Decodable, Identifiable, Hashable {
        let symbol: String
        let name: String
        let exchange: String?
        var id: String { symbol }
    }

    /// Any ticker or company name, via /api/search (Yahoo).
    func searchSymbols(_ query: String) async throws -> [SymbolSearchResult] {
        struct Response: Decodable { let results: [SymbolSearchResult] }
        let url = try makeURL("/api/search", query: ["q": query])
        let data = try await perform(URLRequest(url: url))
        return try decode(Response.self, from: data).results
    }

    /// Quotes for symbols outside the default list, like a searched-and-added watchlist ticker.
    /// Where a flight is going, by callsign (/api/flight-route); nil when the route is unknown.
    func fetchFlightRoute(callsign: String) async throws -> FlightRoute? {
        struct Wrapper: Decodable { let route: FlightRoute? }
        return try decode(Wrapper.self, from: try await perform(URLRequest(url: try makeURL("/api/flight-route", query: ["callsign": callsign])))).route
    }

    /// Active tropical storms with their forecast track and cone, from /api/storms.
    func fetchStorms() async throws -> [Storm] {
        struct Wrapper: Decodable { let storms: [Storm] }
        return try decode(Wrapper.self, from: try await perform(URLRequest(url: try makeURL("/api/storms")))).storms
    }

    /// The next Fed rate decision day ("2026-12-09") from /api/fomc.
    func fetchNextFedDecision() async throws -> String? {
        struct Wrapper: Decodable { let next: String? }
        return try decode(Wrapper.self, from: try await perform(URLRequest(url: try makeURL("/api/fomc")))).next
    }

    /// Famous investors' top holdings from their latest 13F, from /api/pilots.
    func fetchPilots() async throws -> [Pilot] {
        struct Wrapper: Decodable { let pilots: [Pilot] }
        return try decode(Wrapper.self, from: try await perform(URLRequest(url: try makeURL("/api/pilots")))).pilots
    }

    /// The last four quarters of EPS against the estimate (/api/earnings-history).
    func fetchEarningsHistory(symbol: String) async throws -> (quarters: [EarningsQuarter], analysts: AnalystTarget?, insiders: InsiderActivity?, ownership: Ownership?, valuation: ValuationHistory?) {
        struct Wrapper: Decodable { let quarters: [EarningsQuarter]; let analysts: AnalystTarget?; let insiders: InsiderActivity?; let ownership: Ownership?; let valuation: ValuationHistory? }
        let url = try makeURL("/api/earnings-history", query: ["symbol": symbol])
        let w = try decode(Wrapper.self, from: try await perform(URLRequest(url: url)))
        return (w.quarters, w.analysts, w.insiders, w.ownership, w.valuation)
    }

    func fetchQuotes(symbols: [String]) async throws -> [Stock] {
        guard !symbols.isEmpty else { return [] }
        let url = try makeURL("/api/stocks-free", query: ["symbols": symbols.joined(separator: ",")])
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        return try decode([Stock].self, from: try await perform(request))
    }

    func fetchStockQuote(symbol: String) async throws -> Stock? {
        let url = try makeURL("/api/stocks-free", query: ["symbols": symbol])
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let data = try await perform(request)
        return try decode([Stock].self, from: data).first
    }

    func fetchPriceHistory(symbol: String, range: String = "1y") async throws -> PriceHistory {
        let (finalRange, finalInterval): (String, String)
        switch range {
        case "1m", "live": (finalRange, finalInterval) = ("1d", "1m")
        case "15m": (finalRange, finalInterval) = ("5d",  "15m")
        case "5y":  (finalRange, finalInterval) = ("5y",  "1wk")
        case "max": (finalRange, finalInterval) = ("max", "1d")
        case "1d":  (finalRange, finalInterval) = ("1d",  "5m")
        case "5d":  (finalRange, finalInterval) = ("5d",  "15m")
        default:    (finalRange, finalInterval) = (range,  "1d")
        }
        let url = try makeURL("/api/history", query: [
            "symbol": symbol,
            "range": finalRange,
            "interval": finalInterval
        ])
        var request = URLRequest(url: url)
        // Intraday must be today's bars: the URL cache served yesterday's session as "Live".
        if ["live", "1m", "15m", "1d", "5d"].contains(range) { request.cachePolicy = .reloadIgnoringLocalCacheData }
        let data = try await perform(request)
        return try decode(PriceHistory.self, from: data)
    }

    func fetchSparklineData(symbol: String) async throws -> [Double] {
        let cacheKey = "sparkline:\(symbol)"
        if let cached: [Double] = cached(cacheKey) {
            return cached
        }

        let url = try makeURL("/api/history", query: [
            "symbol": symbol,
            "range": "1d",
            "interval": "1m"
        ])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let history = try decode(PriceHistory.self, from: data)
        let prices = history.history.compactMap { $0.close }
        setCache(cacheKey, prices)
        return prices
    }

    func fetchCommodities() async throws -> [CommodityData] {
        let url = try makeURL("/api/commodities")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let commodities = try parseCommodities(data)
        if !commodities.isEmpty { saveMarketCache("commodities", data) }
        return commodities
    }

    private func parseCommodities(_ data: Data) throws -> [CommodityData] {
        let decoded = try decode([String: CommodityResponse].self, from: data)
        return decoded
            .map { key, value in
                CommodityData(
                    name: key.capitalized,
                    price: value.price,
                    change: value.change,
                    changePercent: value.changePercent
                )
            }
            .sorted { $0.name < $1.name }
    }

    /// Ranges the list endpoints leave out: day and 52-week for commodities, 24h range
    /// and volume for crypto. Empty when the server has nothing, never placeholder numbers.
    func fetchMarketStats(symbol: String, isCrypto: Bool) async -> [(String, String)] {
        let range = { (lo: Double?, hi: Double?) -> String? in
            guard let lo, let hi, lo > 0, hi > 0 else { return nil }
            return "\(CurrencyFormatter.formatPrice(lo)) - \(CurrencyFormatter.formatPrice(hi))"
        }
        guard let url = try? makeURL(isCrypto ? "/api/crypto" : "/api/commodities"),
              let data = try? await perform(URLRequest(url: url)),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
        let entry: [String: Any]?
        if isCrypto {
            entry = (json["coins"] as? [[String: Any]])?.first { ($0["symbol"] as? String)?.uppercased() == symbol.uppercased() }
        } else {
            entry = json[symbol.lowercased()] as? [String: Any]
        }
        guard let e = entry else { return [] }
        let n = { (k: String) in (e[k] as? NSNumber)?.doubleValue }
        var out: [(String, String)] = []
        if isCrypto {
            if let r = range(n("low24h"), n("high24h")) { out.append(("24h Range", r)) }
            if let v = n("volume"), v > 0 { out.append(("24h Volume", CurrencyFormatter.formatAbbreviated(v))) }
            if let c = n("marketCap"), c > 0 { out.append(("Market Cap", CurrencyFormatter.formatAbbreviated(c))) }
        } else {
            if let p = n("prevClose"), p > 0 { out.append(("Prev Close", CurrencyFormatter.formatPrice(p))) }
            if let r = range(n("dayLow"), n("dayHigh")) { out.append(("Day Range", r)) }
            if let r = range(n("low52"), n("high52")) { out.append(("52W Range", r)) }
        }
        return out
    }

    func fetchCrypto() async throws -> [CryptoData] {
        let url = try makeURL("/api/prices")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let crypto = try parseCrypto(data)
        if !crypto.isEmpty { saveMarketCache("crypto", data) }
        return crypto
    }

    private func parseCrypto(_ data: Data) throws -> [CryptoData] {
        let decoded = try decode([String: CryptoResponse].self, from: data)
        return decoded
            .map { key, value in
                CryptoData(symbol: key.uppercased(), spot: value.spot, chgPct: value.chgPct)
            }
            .sorted { $0.symbol < $1.symbol }
    }

    struct FearGreedResponse: Codable {
        let score: Int
        let rating: String
    }

    func fetchFearGreed() async throws -> FearGreedResponse {
        // CNN blocks the Worker's IPs, so the server answers with its own two-signal gauge, which
        // sat near 51 while CNN read 40. The device can reach CNN, so the real index comes first.
        if let cnn = try? await fetchFearGreedFromCNN() { return cnn }
        let url = try makeURL("/api/fear-greed")
        return try decode(FearGreedResponse.self, from: try await perform(URLRequest(url: url)))
    }

    private func fetchFearGreedFromCNN() async throws -> FearGreedResponse {
        struct CNN: Decodable {
            struct Index: Decodable { let score: Double; let rating: String }
            let fear_and_greed: Index
        }
        var request = URLRequest(url: URL(string: "https://production.dataviz.cnn.io/index/fearandgreed/graphdata")!)
        request.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", forHTTPHeaderField: "User-Agent")
        request.setValue("https://www.cnn.com/", forHTTPHeaderField: "Referer")
        request.setValue("https://www.cnn.com", forHTTPHeaderField: "Origin")
        request.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
        let (data, _) = try await URLSession.shared.data(for: request)
        let index = try JSONDecoder().decode(CNN.self, from: data).fear_and_greed
        return FearGreedResponse(score: Int(index.score.rounded()), rating: index.rating)
    }

    func fetchNews(force: Bool = false) async throws -> [NewsArticle] {
        // Headlines move slowly; a long TTL keeps the launch prefetch warm until Markets opens.
        // Pull-to-refresh passes force so the user always gets a fresh pull.
        if !force, let cached: [NewsArticle] = cached("news", ttl: 900) { return cached }
        let url = try makeURL("/api/news")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let wrapper = try decode(NewsWrapper.self, from: data)
        if !wrapper.articles.isEmpty { setCache("news", wrapper.articles) }
        return wrapper.articles
    }

    func fetchStockNews(query: String) async throws -> [NewsArticle] {
        let cacheKey = "news:\(query)"
        if let cached: [NewsArticle] = cached(cacheKey) { return cached }
        let url = try makeURL("/api/news", query: ["q": query])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let wrapper = try decode(NewsWrapper.self, from: data)
        setCache(cacheKey, wrapper.articles)
        return wrapper.articles
    }

    func fetchVenueDetails(name: String, lat: Double, lon: Double) async throws -> VenueDetails {
        let cacheKey = "venue:\(name.lowercased()):\(String(format: "%.4f", lat)):\(String(format: "%.4f", lon))"
        if let cached: VenueDetails = cached(cacheKey) { return cached }
        let url = try makeURL("/api/venue-details", query: [
            "name": name, "lat": String(lat), "lon": String(lon),
        ])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let details = try decode(VenueDetails.self, from: data)
        setCache(cacheKey, details)
        return details
    }

    func fetchMacro() async throws -> [MacroIndicator] {
        let url = try makeURL("/api/macro")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode([MacroIndicator].self, from: data)
    }

    func fetchDailyBrief() async throws -> DailyBrief {
        if let cached: DailyBrief = cached("daily-brief") { return cached }
        let url = try makeURL("/api/daily-brief")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let brief = try decode(DailyBrief.self, from: data)
        setCache("daily-brief", brief)
        return brief
    }

    // MARK: - Tally

    struct TallyResponse: Decodable {
        struct NextPayment: Decodable {
            let date: String
            let daysUntil: Int
            let amount: String?
        }
        let nextPayment: NextPayment
    }

    func fetchNextPayday() async throws -> TallyResponse.NextPayment {
        let url = try makeURL("/api/tally", query: ["action": "next-payment"])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let response = try decode(TallyResponse.self, from: data)
        return response.nextPayment
    }

    // MARK: - Autopilot

    func fetchAutopilot() async throws -> AutopilotState {
        let url = try makeURL("/api/broker/autopilot")
        let data = try await perform(URLRequest(url: url))
        return try decode(AutopilotState.self, from: data)
    }

    @discardableResult
    func updateAutopilot(_ settings: AutopilotSettings) async throws -> AutopilotSettings {
        let url = try makeURL("/api/broker/autopilot")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(settings)
        let data = try await perform(request)
        struct Response: Decodable {
            let ok: Bool
            let settings: AutopilotSettings
        }
        return try decode(Response.self, from: data).settings
    }

    func placeManualTrade(accountId: String, symbol: String, side: String, qty: Double) async throws {
        let url = try makeURL("/api/broker/trade")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body = [
            "accountId": accountId,
            "symbol": symbol.uppercased(),
            "side": side.lowercased(),
            "qty": qty,
        ] as [String: Any]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        _ = try await perform(request)
    }

    struct BrokerSyncResponse: Decodable {
        struct Connection: Decodable {
            let id: String
            let brokerName: String?
            let disabled: Bool?
        }
        let ok: Bool
        let linked: Bool?
        let skipped: Bool?
        let linkUrl: String?
        let connections: [Connection]?
        let upgradeRequired: Bool?
        let cached: Bool?
    }

    /// POST /api/broker/sync, returns linkUrl when no brokerage is linked yet,
    /// otherwise refreshes and returns the linked snapshot. Pass a SnapTrade
    /// broker slug (e.g. "WEALTHSIMPLE") to deep-link that brokerage's login.
    func syncBroker(broker: String? = nil, action: String? = nil, force: Bool? = nil) async throws -> BrokerSyncResponse {
        let url = try makeURL("/api/broker/sync")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        // SnapTrade registration/link can be slow but must not hang the UI forever
        request.timeoutInterval = 30
        if broker != nil || action != nil || force != nil {
            struct Body: Encodable { let broker: String?, action: String?, force: Bool? }
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(Body(broker: broker, action: action, force: force))
        }
        let data = try await perform(request)
        return try decode(BrokerSyncResponse.self, from: data)
    }

    /// POST /api/broker/disconnect, removes the linked brokerage connection(s)
    /// and clears the server-side snapshot.
    /// Removes one brokerage login, or every one when connectionId is nil.
    func disconnectBroker(connectionId: String? = nil) async throws {
        let url = try makeURL("/api/broker/disconnect")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["connectionId": connectionId])
        _ = try await perform(request)
    }

    struct BankResponse: Decodable {
        struct Bank: Decodable, Identifiable { let itemId: String; let name: String; let stopped: Bool?; var id: String { itemId } }
        let configured: Bool?
        let banks: [Bank]?
        let linkUrl: String?
        let syncedAt: String?
    }

    /// POST /api/bank: Plaid link for RBC, Wealthsimple and other Canadian banks. "status" also pulls
    /// new transactions into one statement per month. Owner only on the server.
    func bank(action: String, itemId: String? = nil) async throws -> BankResponse {
        var request = URLRequest(url: try makeURL("/api/bank"))
        request.httpMethod = "POST"
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["action": action, "itemId": itemId].compactMapValues { $0 })
        return try decode(BankResponse.self, from: try await perform(request))
    }

    // MARK: - Portfolio

    func fetchPortfolio() async throws -> Portfolio {
        let url = try makeURL("/api/portfolio", query: ["action": "get"])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(Portfolio.self, from: data)
    }

    func fetchFinanceData() async throws -> FinanceData {
        let url = try makeURL("/api/portfolio", query: ["action": "get"])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(FinanceData.self, from: data)
    }

    func fetchGainHistory() async throws -> [GainHistory.Point] {
        let url = try makeURL("/api/portfolio/history", query: ["limit": "365"])
        return try GainHistory.points(from: try await perform(URLRequest(url: url)))
    }

    func fetchNetWorthHistory() async throws -> [Performance.Point] {
        let url = try makeURL("/api/portfolio/history", query: ["limit": "365"])
        return try Performance.series(from: try await perform(URLRequest(url: url)))
    }

    func updateFinanceData(_ financeData: FinanceData) async throws {
        let url = try makeURL("/api/portfolio", query: ["action": "update"])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var payload = try JSONEncoder().encode(financeData)
        // Add _fullReplace flag so server does a full overwrite
        if var json = try? JSONSerialization.jsonObject(with: payload) as? [String: Any] {
            json["_fullReplace"] = true
            payload = try JSONSerialization.data(withJSONObject: json)
        }
        request.httpBody = payload
        _ = try await perform(request)
    }

    func fetchStatements() async throws -> [Statement] {
        let url = try makeURL("/api/statements")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let wrapper = try decode(StatementsWrapper.self, from: data)
        lastRecurring = wrapper.recurring ?? []
        lastIncome = wrapper.income ?? []
        lastStopped = wrapper.stopped ?? []
        lastCashflow = wrapper.cashflow ?? []
        lastInsights = wrapper.insights ?? []
        return wrapper.statements
    }

    /// Recurring charges from the most recent fetchStatements call.
    private(set) var lastRecurring: [RecurringCharge] = []
    /// Paydays the server found repeating (detectRecurring with income), for the 30 day cash line.
    /// Bills that missed two cycles: subscriptions that stopped.
    private(set) var lastStopped: [RecurringCharge] = []
    private(set) var lastIncome: [RecurringCharge] = []
    private(set) var lastCashflow: [CashflowMonth] = []
    private(set) var lastInsights: [MoneyInsight] = []

    func uploadStatement(filename: String, contentBase64: String, text: String = "") async throws -> [Statement] {
        let url = try makeURL("/api/statements", query: ["action": "upload"])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        // A server-side fallback parse can take 12s; the default 15s would call a landed upload a failure.
        request.timeoutInterval = 45
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        // Text comes from PDFKit on-device, so the server never has to parse the PDF.
        request.httpBody = try JSONEncoder().encode(["filename": filename, "contentBase64": contentBase64, "text": text])
        let data = try await perform(request)
        let wrapper = try decode(StatementsWrapper.self, from: data)
        return wrapper.statements
    }

    func deleteStatement(id: String) async throws -> [Statement] {
        let url = try makeURL("/api/statements", query: ["action": "delete", "id": id])
        var request = URLRequest(url: url)
        request.httpMethod = "DELETE"
        let data = try await perform(request)
        let wrapper = try decode(StatementsWrapper.self, from: data)
        return wrapper.statements
    }

    func markStatementsReviewed() async throws -> [Statement] {
        var request = URLRequest(url: try makeURL("/api/statements", query: ["action": "mark-reviewed"]))
        request.httpMethod = "PATCH"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data("{}".utf8)
        return try decode(StatementsWrapper.self, from: try await perform(request)).statements
    }

    func editStatementTransaction(id: String, transactionId: String, category: String) async throws -> [Statement] {
        let url = try makeURL("/api/statements", query: ["action": "edit-transaction"])
        var request = URLRequest(url: url)
        request.httpMethod = "PATCH"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode([
            "id": id,
            "transactionId": transactionId,
            "category": category,
        ])
        let data = try await perform(request)
        let wrapper = try decode(StatementsWrapper.self, from: data)
        return wrapper.statements
    }

    // MARK: - Watchlist

    /// Named lists live beside the main watchlist; Shared/WatchlistLists.swift wraps this.
    func watchlistListsRequest(method: String, body: Data?) async throws -> [WatchlistList] {
        var request = URLRequest(url: try makeURL("/api/watchlist-lists"))
        request.httpMethod = method
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        struct Wrapper: Decodable { let lists: [WatchlistList] }
        return try decode(Wrapper.self, from: try await perform(request)).lists
    }

    func fetchWatchlist() async throws -> [WatchlistItem] {
        let url = try makeURL("/api/watchlist")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode([WatchlistItem].self, from: data)
    }

    func addToWatchlist(symbol: String) async throws -> WatchlistItem {
        let url = try makeURL("/api/watchlist")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["symbol": symbol])

        let data = try await perform(request)
        return try decode(WatchlistItem.self, from: data)
    }

    func removeFromWatchlist(symbol: String) async throws {
        let url = try makeURL("/api/watchlist", query: ["symbol": symbol])
        var request = URLRequest(url: url)
        request.httpMethod = "DELETE"
        _ = try await perform(request)
    }

    // MARK: - Alerts

    func fetchAlerts() async throws -> [PriceAlert] {
        let url = try makeURL("/api/alerts")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode([PriceAlert].self, from: data)
    }

    /// The server fills the target for 52 week and earnings alerts, so those send no price.
    func createAlert(symbol: String, targetPrice: Double?, direction: PriceAlert.Direction, kind: String = "price") async throws -> PriceAlert {
        let url = try makeURL("/api/alerts")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        var body: [String: Any] = ["symbol": symbol, "direction": direction.rawValue, "kind": kind]
        if let targetPrice { body["target_price"] = targetPrice }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let data = try await perform(request)
        return try decode(PriceAlert.self, from: data)
    }

    func deleteAlert(id: String) async throws {
        let url = try makeURL("/api/alerts", query: ["id": id])
        var request = URLRequest(url: url)
        request.httpMethod = "DELETE"
        _ = try await perform(request)
    }

    // MARK: - Situation Data

    func fetchEarthquakes(lat: Double? = nil, lon: Double? = nil, radius: Int = 500) async throws -> [Earthquake] {
        var params: [String: String] = ["radius": "\(radius)"]
        if let lat { params["lat"] = "\(lat)" }
        if let lon { params["lon"] = "\(lon)" }
        let url = try makeURL("/api/earthquakes", query: params)
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(EarthquakeResponse.self, from: data).earthquakes
    }

    func fetchFlights(lamin: Double, lomin: Double, lamax: Double, lomax: Double) async throws -> [Flight] {
        let url = try makeURL("/api/flights", query: [
            "lamin": String(lamin),
            "lomin": String(lomin),
            "lamax": String(lamax),
            "lomax": String(lomax),
        ])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(FlightResponse.self, from: data).states
    }

    func fetchIncidents(lat: Double, lon: Double, lamin: Double? = nil, lomin: Double? = nil, lamax: Double? = nil, lomax: Double? = nil) async throws -> [Incident] {
        var params: [String: String] = ["lat": String(lat), "lon": String(lon)]
        if let lamin, let lomin, let lamax, let lomax {
            params["lamin"] = String(lamin)
            params["lomin"] = String(lomin)
            params["lamax"] = String(lamax)
            params["lomax"] = String(lomax)
        }
        let url = try makeURL("/api/incidents", query: params)
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(IncidentResponse.self, from: data).incidents
    }

    func fetchWeatherAlerts(lat: Double, lon: Double) async throws -> [WeatherAlert] {
        let url = try makeURL("/api/weather-alerts", query: [
            "lat": String(lat),
            "lon": String(lon),
        ])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(WeatherAlertResponse.self, from: data).alerts
    }

    // MARK: - Additional Situation Data

    func fetchCrime(lat: Double, lon: Double) async throws -> [CrimeIncident] {
        let url = try makeURL("/api/crime", query: [
            "lat": String(lat),
            "lon": String(lon),
        ])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(CrimeResponse.self, from: data).incidents
    }

    func fetchLocalEvents(lat: Double, lon: Double) async throws -> [LocalEvent] {
        let url = try makeURL("/api/local-events", query: [
            "lat": String(lat),
            "lon": String(lon),
        ])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(LocalEventResponse.self, from: data).events
    }

    func fetchPlaces(lat: Double, lon: Double) async throws -> [LocalEvent] {
        let url = try makeURL("/api/places", query: ["lat": String(lat), "lon": String(lon)])
        return try decode(PlacesResponse.self, from: await perform(URLRequest(url: url))).places
    }

    func fetchTraffic(lat: Double, lon: Double, lamin: Double? = nil, lomin: Double? = nil, lamax: Double? = nil, lomax: Double? = nil) async throws -> TrafficData {
        var params: [String: String] = ["lat": String(lat), "lon": String(lon), "resolved": "1"]
        if let lamin, let lomin, let lamax, let lomax {
            params["lamin"] = String(lamin)
            params["lomin"] = String(lomin)
            params["lamax"] = String(lamax)
            params["lomax"] = String(lomax)
        }
        let url = try makeURL("/api/traffic", query: params)
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(TrafficData.self, from: data)
    }

    func fetchWildfires(lat: Double, lon: Double) async throws -> [Wildfire] {
        let url = try makeURL("/api/wildfires", query: [
            "lat": String(lat),
            "lon": String(lon),
        ])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let response = try decode(WildfireResponse.self, from: data)
        return response.fires
    }

    func fetchAQI(lat: Double, lon: Double) async throws -> [AQIReading] {
        let url = try makeURL("/api/aqi", query: [
            "lat": String(lat),
            "lon": String(lon),
        ])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(AQIResponse.self, from: data).readings
    }

    // MARK: - People Search

    func fetchPeople(query: String) async throws -> PersonProfile {
        let url = try makeURL("/api/people", query: ["q": query])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        return try decode(PersonProfile.self, from: data)
    }

    // MARK: - People Index

    func fetchPeopleIndex() async throws -> [IndexedPerson] {
        let url = try makeURL("/api/people-index")
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let response = try decode(PeopleIndexResponse.self, from: data)
        return response.people
    }

    func indexPerson(_ person: IndexedPerson) async throws -> IndexedPerson {
        let url = try makeURL("/api/people-index")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(person)
        let data = try await perform(request)
        let response = try decode(IndexPersonResponse.self, from: data)
        return response.person
    }

    func updatePerson(_ person: IndexedPerson) async throws -> IndexedPerson {
        try await indexPerson(person)
    }

    func deletePerson(id: String) async throws {
        let url = try makeURL("/api/people-index", query: ["id": id])
        var request = URLRequest(url: url)
        request.httpMethod = "DELETE"
        _ = try await perform(request)
    }

    func enrichPerson(personId: String) async throws -> PersonEnrichment? {
        let url = try makeURL("/api/people-enrich")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["personId": personId])
        let data = try await perform(request)
        let response = try decode(EnrichResponse.self, from: data)
        return response.enrichment
    }

    func fetchCrossref(personId: String) async throws -> [NewsMention] {
        let url = try makeURL("/api/people-crossref", query: ["personId": personId])
        let request = URLRequest(url: url)
        let data = try await perform(request)
        let response = try decode(CrossrefResponse.self, from: data)
        return response.mentions
    }

    // MARK: - Article Extraction

    struct ArticleContent: Decodable {
        let title: String
        let content: String
        let htmlContent: String?
        let author: String?
        let siteName: String?
        let excerpt: String?
    }

    func fetchArticle(url: String) async throws -> ArticleContent {
        let apiUrl = try makeURL("/api/defuddle", query: ["url": url])
        let request = URLRequest(url: apiUrl)
        let data = try await perform(request)
        return try decode(ArticleContent.self, from: data)
    }

    // MARK: - Avatar

    @discardableResult
    func uploadAvatar(imageData: Data) async throws -> String {
        let url = try makeURL("/api/avatar")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body = ["image": imageData.base64EncodedString()]
        request.httpBody = try JSONEncoder().encode(body)
        let data = try await perform(request)
        let response = try decode(AvatarResponse.self, from: data)
        guard let avatarUrl = response.avatarUrl else {
            throw APIError.decodingError("No avatarUrl in response")
        }
        return avatarUrl
    }

    func deleteAvatar() async throws {
        let url = try makeURL("/api/avatar")
        var request = URLRequest(url: url)
        request.httpMethod = "DELETE"
        _ = try await perform(request)
    }

    // MARK: - Ontology

    func fetchOntologyStats() async throws -> OntologyStatsResponse {
        let url = try makeURL("/api/ontology", query: ["action": "stats"])
        let data = try await perform(URLRequest(url: url))
        return try decode(OntologyStatsResponse.self, from: data)
    }

    func listOntologyObjects(type: OntologyObjectType, limit: Int = 50) async throws -> [OntologyObject] {
        let url = try makeURL("/api/ontology", query: ["action": "list", "type": type.rawValue, "limit": String(limit)])
        let data = try await perform(URLRequest(url: url))
        let response = try decode(OntologyListResponse.self, from: data)
        return response.objects
    }

    func getOntologyObject(id: String) async throws -> OntologyObject {
        let url = try makeURL("/api/ontology", query: ["action": "get", "id": id])
        let data = try await perform(URLRequest(url: url))
        return try decode(OntologyObject.self, from: data)
    }

    func upsertOntologyObject(_ object: OntologyObject) async throws {
        let url = try makeURL("/api/ontology", query: ["action": "upsert"])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(object)
        _ = try await perform(request)
    }

    func batchUpsertOntology(_ objects: [OntologyObject]) async throws -> Int {
        let url = try makeURL("/api/ontology", query: ["action": "batch"])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["objects": objects])
        let data = try await perform(request)
        let response = try decode(OntologyBatchResponse.self, from: data)
        return response.upserted
    }

    func linkOntologyObjects(type: RelationshipType, sourceId: String, targetId: String) async throws {
        let url = try makeURL("/api/ontology", query: ["action": "link"])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: String] = ["type": type.rawValue, "sourceId": sourceId, "targetId": targetId]
        request.httpBody = try JSONEncoder().encode(body)
        _ = try await perform(request)
    }

    func getOntologyRelationships(id: String) async throws -> OntologyRelationshipsResponse {
        let url = try makeURL("/api/ontology", query: ["action": "relationships", "id": id])
        let data = try await perform(URLRequest(url: url))
        return try decode(OntologyRelationshipsResponse.self, from: data)
    }

    func queryOntology(type: OntologyObjectType, key: String? = nil, value: String? = nil) async throws -> [OntologyObject] {
        var params = ["action": "query", "type": type.rawValue]
        if let key { params["key"] = key }
        if let value { params["value"] = value }
        let url = try makeURL("/api/ontology", query: params)
        let data = try await perform(URLRequest(url: url))
        let response = try decode(OntologyListResponse.self, from: data)
        return response.objects
    }

    // MARK: - Internals

    private func makeURL(_ path: String, query: [String: String] = [:]) throws -> URL {
        var components = URLComponents(string: baseURL + path)
        if !query.isEmpty {
            components?.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        guard let url = components?.url else { throw APIError.invalidURL }
        return url
    }

    private func perform(_ request: URLRequest) async throws -> Data {
        let isNews = request.url?.path == "/api/news"
        // Places already fails over across three mirrors server-side; retrying here just stretches the spinner.
        let maxRetries = isNews || request.url?.path == "/api/places" ? 0 : 2
        let requestSession = isNews ? newsSession : session
        var lastError: Error?

        for attempt in 0...maxRetries {
            if attempt > 0 {
                try? await Task.sleep(for: .seconds(1))
            }

            let data: Data
            let response: URLResponse
            do {
                (data, response) = try await requestSession.data(for: request)
            } catch let urlError as URLError {
                switch urlError.code {
                case .cancelled:
                    throw CancellationError()
                case .networkConnectionLost:
                    lastError = APIError.networkError(urlError.localizedDescription)
                    continue
                case .timedOut:
                    // Retrying a timeout tripled the wait to ~47s; one timeout is answer enough.
                    throw APIError.networkError("The server took too long to answer")
                case .notConnectedToInternet:
                    throw APIError.networkError("No internet connection")
                default:
                    throw APIError.networkError(urlError.localizedDescription)
                }
            }

            guard let http = response as? HTTPURLResponse else {
                throw APIError.httpError(0, "No HTTP response")
            }

            // 500s here are usually the Yahoo Finance crumb/rate-limit flake (see CLAUDE.md
            // "Known Issues"), not a real server error; retrying like a 503 self-heals most of them
            // instead of leaving stocks stale until the next poll.
            if (http.statusCode == 503 || http.statusCode == 500) && attempt < maxRetries {
                lastError = APIError.httpError(http.statusCode, "Server temporarily unavailable")
                continue
            }

            guard (200...299).contains(http.statusCode) else {
                if http.statusCode == 401 { throw APIError.unauthorized }
                let body = String(data: data, encoding: .utf8) ?? "unknown"
                // HTML error pages and proxy text are never shown raw.
                let message = Self.parseErrorMessage(body) ?? HTTPURLResponse.localizedString(forStatusCode: http.statusCode).capitalized
                throw APIError.httpError(http.statusCode, message)
            }
            return data
        }

        throw lastError ?? APIError.networkError("Request failed after retries")
    }

    private static func parseErrorMessage(_ body: String) -> String? {
        guard let data = body.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let error = json["error"] as? String
        else { return nil }
        return error
    }

    private func decode<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        do {
            return try decoder.decode(type, from: data)
        } catch {
            let preview = String(data: data.prefix(500), encoding: .utf8) ?? "<binary>"
            print("[EpiphanyAPI] Decode \(T.self) failed: \(error)")
            print("[EpiphanyAPI] Response body: \(preview)")
            throw APIError.decodingError("Failed to decode \(T.self): \(error.localizedDescription)")
        }
    }
}

private struct AuthResponse: Decodable {
    let ok: Bool?
    let authenticated: Bool?
    let user: User?
}

private struct AuthActionResponse: Decodable {
    let ok: Bool?
    let message: String?
    let user: User?
}

private struct NewsWrapper: Decodable {
    let articles: [NewsArticle]
}

private struct StatementsWrapper: Decodable {
    let statements: [Statement]
    let recurring: [RecurringCharge]?
    let income: [RecurringCharge]?
    let stopped: [RecurringCharge]?
    let cashflow: [CashflowMonth]?
    let insights: [MoneyInsight]?
}

extension ISO8601DateFormatter {
    /// "2026-10-03" style dates from the server.
    static func dateOnly(_ string: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withFullDate]
        // Local midnight: the default is GMT, which put every bill and month a day early west of Greenwich.
        f.timeZone = .current
        return f.date(from: string)
    }
}

/// A charge the server found repeating across statements (detectRecurring).
struct RecurringCharge: Decodable, Identifiable, Hashable {
    let merchant: String
    let name: String
    let amount: Double
    let cadence: String
    let nextDate: String
    let priceDelta: Double
    /// Statement months it was paid in ("2026-08"), oldest first; nil from an older server.
    var months: [String]? = nil
    /// Last statement date it was paid ("2026-04-01").
    var lastDate: String? = nil
    var id: String { "\(merchant)-\(amount)" }

    /// What it costs per month, so biweekly and yearly bills add up with the rest.
    var monthlyAmount: Double {
        switch cadence {
        case "biweekly": amount * 26 / 12
        case "yearly": amount / 12
        default: amount
        }
    }
}

private struct EarthquakeResponse: Decodable {
    let earthquakes: [Earthquake]
}

private struct FlightResponse: Decodable {
    let states: [Flight]
}

private struct IncidentResponse: Decodable {
    let incidents: [Incident]
}

private struct WeatherAlertResponse: Decodable {
    let alerts: [WeatherAlert]
}

private struct CrimeResponse: Decodable {
    let incidents: [CrimeIncident]
}

private struct LocalEventResponse: Decodable {
    let events: [LocalEvent]
}

private struct CommodityResponse: Decodable {
    let price: Double
    let change: Double
    let changePercent: Double

    private enum CodingKeys: String, CodingKey {
        case price
        case change
        case changePercent
        case change_percent
        case chgPct
        case chg_pct
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        price = try container.decodeIfPresent(Double.self, forKey: .price) ?? 0
        change = try container.decodeIfPresent(Double.self, forKey: .change) ?? 0
        changePercent = try container.decodeIfPresent(Double.self, forKey: .changePercent)
            ?? container.decodeIfPresent(Double.self, forKey: .change_percent)
            ?? container.decodeIfPresent(Double.self, forKey: .chgPct)
            ?? container.decodeIfPresent(Double.self, forKey: .chg_pct)
            ?? 0
    }
}

private struct AvatarResponse: Decodable {
    let ok: Bool?
    let avatarUrl: String?
}

private struct CryptoResponse: Decodable {
    let spot: Double
    let chgPct: Double

    private enum CodingKeys: String, CodingKey {
        case spot
        case chgPct
        case chg_pct
        case changePercent
        case change_percent
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        spot = try container.decodeIfPresent(Double.self, forKey: .spot) ?? 0
        chgPct = try container.decodeIfPresent(Double.self, forKey: .chgPct)
            ?? container.decodeIfPresent(Double.self, forKey: .chg_pct)
            ?? container.decodeIfPresent(Double.self, forKey: .changePercent)
            ?? container.decodeIfPresent(Double.self, forKey: .change_percent)
            ?? 0
    }
}

// MARK: - Price History

struct PriceHistory: Codable {
    let history: [DataPoint]

    struct DataPoint: Codable, Identifiable {
        let date: String
        let open: Double?
        let high: Double?
        let low: Double?
        let close: Double
        let volume: Int?

        var id: String { date }

        var parsedDate: Date? {
            DateParsing.parse(date)
        }
    }
}

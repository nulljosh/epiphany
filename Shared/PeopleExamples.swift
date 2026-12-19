import Foundation

/// People to try in an empty People search: investors, central bankers and the heads of companies you can look up in
/// Markets. Each has a Wikipedia page with a photo. Same list as PEOPLE_EXAMPLES in src/utils/peopleExamples.js.
enum PeopleExamples {
    static let names = [
        "Warren Buffett", "Jensen Huang", "Mark Carney", "Lisa Su",
        "Tim Cook", "Christine Lagarde", "Satya Nadella", "Cathie Wood",
        "Jamie Dimon", "Mary Barra", "Sam Altman", "Bill Ackman"
    ]

    static var photosURL: URL? {
        var parts = URLComponents(string: "https://en.wikipedia.org/w/api.php")
        parts?.queryItems = [("action", "query"), ("prop", "pageimages"), ("pithumbsize", "96"), ("format", "json"),
                             ("redirects", "1"), ("titles", names.joined(separator: "|"))].map { URLQueryItem(name: $0.0, value: $0.1) }
        return parts?.url
    }

    /// Wikipedia's answer as name to photo. Anyone without a photo is left out.
    static func parse(_ data: Data) -> [String: URL] {
        struct Reply: Decodable {
            struct Query: Decodable { let pages: [String: Page] }
            struct Page: Decodable { let title: String; let thumbnail: Thumb? }
            struct Thumb: Decodable { let source: URL }
            let query: Query
        }
        guard let reply = try? JSONDecoder().decode(Reply.self, from: data) else { return [:] }
        let pairs = reply.query.pages.values.compactMap { page in page.thumbnail.map { (page.title, $0.source) } }
        return Dictionary(pairs, uniquingKeysWith: { first, _ in first })
    }

    /// One call for everyone.
    static func photos() async -> [String: URL] {
        guard let url = photosURL, let (data, _) = try? await URLSession.shared.data(from: url) else { return [:] }
        return parse(data)
    }
}

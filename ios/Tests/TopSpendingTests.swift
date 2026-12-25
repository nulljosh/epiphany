import UIKit
import XCTest
@testable import Epiphany

final class TopSpendingTests: XCTestCase {
    func testYearToDate() throws {
        let json = #"[{"month":"Dec","sortKey":"2025-12","total":999,"categories":{"food":999}},{"month":"Jul","sortKey":"2026-07","total":6800,"categories":{"food":260,"coffee":40,"housing":1500,"uncategorized":5000}},{"month":"Aug","sortKey":"2026-08","total":250,"categories":{"food":200,"vape":50}}]"#
        let months = try JSONDecoder().decode([FinanceData.SpendingMonth].self, from: Data(json.utf8))
        let ytd = TopSpending.yearToDate(months, year: 2026)
        XCTAssertEqual(ytd.months, 2)
        XCTAssertEqual(ytd.rows.map(\.name), ["Housing", "Food", "Fun"])
        XCTAssertEqual(ytd.rows.map(\.amount), [1500, 500, 50])
    }

    /// Spending starts from an uploaded PDF: a made-up statement must come out of PDFKit one row per line.
    /// tests/api/statements.test.js uploads these same lines to the server; keep the two in step.
    /// It lives in this class because CI runs only a few named ones.
    @MainActor
    func testReadsASampleStatementPDF() {
        let lines = [
            "DATE POSTED DATE DESCRIPTION AMOUNT (CAD) BALANCE (CAD)",
            "2026-03-02 2026-03-02 Direct deposit from Sample Employer $1,500.00 $1,900.00",
            "2026-03-05 2026-03-06 Sample Grocery Store –$54.25 $1,845.75",
            "2026-03-09 2026-03-10 Sample Coffee Shop –$4.50 $1,841.25",
        ]
        let font = UIFont(name: "Helvetica", size: 10) ?? .systemFont(ofSize: 10)
        let pdf = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).pdfData { context in
            context.beginPage()
            for (index, line) in lines.enumerated() {
                (line as NSString).draw(at: CGPoint(x: 40, y: 60 + 24 * CGFloat(index)), withAttributes: [.font: font])
            }
        }
        let read = StatementManagerSheet.pdfText(pdf)
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        XCTAssertEqual(read, lines)
        XCTAssertEqual(StatementManagerSheet.pdfText(Data("not a PDF".utf8)), "")
    }
}

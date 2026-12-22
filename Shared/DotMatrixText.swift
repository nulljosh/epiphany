import SwiftUI

/// Text drawn in dots, like a Wall Street ticker tape. `pitch` is the distance between dots;
/// the text is seven dots tall. Anything without a glyph stays plain text in the current font.
struct DotMatrixText: View {
    let text: String
    let pitch: CGFloat

    var body: some View {
        let characters = Array(text.uppercased())
        if characters.isEmpty || characters.contains(where: { DotMatrixShape.glyphs[$0] == nil }) {
            Text(text)
        } else {
            DotMatrixShape(characters: characters)
                .frame(width: CGFloat(characters.count * 6 - 1) * pitch, height: 7 * pitch)
                .contentShape(Rectangle())
                .accessibilityRepresentation { Text(text) }
        }
    }
}

private struct DotMatrixShape: Shape {
    let characters: [Character]

    /// 5x7 dot glyphs, top row first. Each character is one row's five dots as a base-32 number.
    /// Same table as src/components/DotText.jsx.
    private static let table: [Character: String] = [
        "0": "ehjlphe", "1": "4c4444e", "2": "eh1248v", "3": "v2421he", "4": "26aiv22",
        "5": "vgu11he", "6": "68guhhe", "7": "v124888", "8": "ehhehhe", "9": "ehhf12c",
        "A": "ehhvhhh", "B": "uhhuhhu", "C": "ehggghe", "D": "sihhhis", "E": "vgguggv",
        "F": "vgguggg", "G": "ehgnhhf", "H": "hhhvhhh", "I": "e44444e", "J": "72222ic",
        "K": "hikokih", "L": "ggggggv", "M": "hrllhhh", "N": "hhpljhh", "O": "ehhhhhe",
        "P": "uhhuggg", "Q": "ehhhlid", "R": "uhhukih", "S": "fgge11u", "T": "v444444",
        "U": "hhhhhhe", "V": "hhhhha4", "W": "hhhllla", "X": "hha4ahh", "Y": "hhha444",
        "Z": "v1248gv", " ": "0000000", "$": "4fke5u4", "%": "op248j3", ".": "00000cc",
        ",": "0000c48", "-": "000v000", "+": "044v440", "=": "00v0v00", "^": "4ah0000",
        "/": "01248g0", "&": "cik8lid"
    ]
    static let glyphs: [Character: [Int]] = table.mapValues { rows in rows.compactMap { Int(String($0), radix: 32) } }

    func path(in rect: CGRect) -> Path {
        let pitch = rect.height / 7
        let dot = pitch * 0.85
        let inset = (pitch - dot) / 2
        var path = Path()
        for (index, character) in characters.enumerated() {
            for (row, bits) in (Self.glyphs[character] ?? []).enumerated() {
                for column in 0..<5 where bits & (16 >> column) != 0 {
                    path.addEllipse(in: CGRect(
                        x: rect.minX + CGFloat(index * 6 + column) * pitch + inset,
                        y: rect.minY + CGFloat(row) * pitch + inset,
                        width: dot,
                        height: dot
                    ))
                }
            }
        }
        return path
    }
}

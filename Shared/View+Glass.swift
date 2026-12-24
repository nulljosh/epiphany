import SwiftUI

/// Map controls from the design kit (brand/BRAND.md): round, one height in a row.
/// 48pt on iPhone; the Mac keeps its search field's 36pt.
enum MapControl {
    #if os(macOS)
    static let height: CGFloat = 36
    #else
    static let height: CGFloat = 48
    #endif
}

extension View {
    /// Label shape shared by the map chips. The caller adds the glass or the fill.
    func mapChip() -> some View {
        font(.caption.weight(.semibold))
            .padding(.horizontal, 14)
            .frame(minHeight: MapControl.height)
            .contentShape(Capsule())
    }
}

// ponytail: one helper, not a glass design system.
// Liquid Glass on 26+; the pre-26 material is the fallback. Floating controls only ,
// cards and list fills stay material on purpose.
extension View {
    @ViewBuilder
    func liquidGlass(in shape: some Shape,
                     interactive: Bool = false,
                     fallback: Material = .regularMaterial) -> some View {
        if #available(iOS 26, macOS 26, *) {
            self.glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
        } else {
            self.background(fallback, in: shape)
        }
    }
}

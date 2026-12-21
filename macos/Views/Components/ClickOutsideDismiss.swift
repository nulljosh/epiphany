import AppKit
import SwiftUI

extension View {
    /// Closes this sheet on a click in the window behind it. A Mac sheet otherwise only listens to Escape.
    /// Apply to the sheet's content, not to the view that presents it.
    func dismissOnClickOutside() -> some View { modifier(ClickOutsideDismiss()) }
}

private struct ClickOutsideDismiss: ViewModifier {
    @Environment(\.dismiss) private var dismiss
    @State private var monitor: Any?

    func body(content: Content) -> some View {
        content
            .onAppear {
                guard monitor == nil else { return }
                monitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { event in
                    // Only the window holding a sheet counts as outside; clicks in the sheet pass through.
                    guard event.window?.attachedSheet != nil else { return event }
                    dismiss()
                    return nil
                }
            }
            .onDisappear {
                if let monitor { NSEvent.removeMonitor(monitor) }
                monitor = nil
            }
    }
}

import AppKit

/// 保留系统标题、拖动区与窗口按钮。调用方在窗口存活期间持有本对象。
@MainActor public final class ProductWindowChrome: NSObject, NSToolbarDelegate {
    /// 网页或 SwiftUI 已提供标题区。宿主为系统按钮让位并保留非交互拖动区。
    public static func integrateContent(in window: NSWindow, background: NSColor? = nil) {
        guard window.styleMask.contains(.titled) else { return }
        if !window.styleMask.contains(.fullSizeContentView) {
            window.styleMask.insert(.fullSizeContentView)
        }
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        if let background { window.backgroundColor = background }
    }

    private let actions: [NSToolbarItem]

    public init(window: NSWindow, identifier: String, background: NSColor, actions: [NSToolbarItem]) {
        self.actions = actions
        super.init()
        let bar = NSToolbar(identifier: identifier)
        bar.delegate = self
        bar.displayMode = .iconOnly
        bar.allowsUserCustomization = false
        window.toolbarStyle = .unified
        window.titleVisibility = .visible
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.backgroundColor = background
        window.toolbar = bar
    }

    public func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [.flexibleSpace] + actions.map { $0.itemIdentifier }
    }
    public func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        toolbarDefaultItemIdentifiers(toolbar)
    }
    public func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier,
                        willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        actions.first { $0.itemIdentifier == id }
    }
}

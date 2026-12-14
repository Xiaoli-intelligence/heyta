import Foundation
import HeytaShellCore
import WebKit

@MainActor
final class ShellTextRecognitionBridge: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol == "heyta-local",
              message.frameInfo.securityOrigin.host == "app",
              let encoded = message.body as? String, encoded.utf8.count <= 23_000_000 else {
            replyHandler(nil, "invalid-image")
            return
        }
        Task {
            do {
                let json = try await Task.detached(priority: .userInitiated) {
                    guard let data = Data(base64Encoded: encoded) else { throw CocoaError(.fileReadCorruptFile) }
                    return try JSONEncoder().encode(ScreenText.recognize(data))
                }.value
                replyHandler(String(decoding: json, as: UTF8.self), nil)
            } catch {
                replyHandler(nil, "recognition-failed")
            }
        }
    }
}

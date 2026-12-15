#if HEYTA_SPARKLE
import SwiftUI
import Sparkle

/// 只接收本地主页面的联网决定。更新源和公钥由已签名的应用提供，网页不能指定。
@MainActor
final class MacUpdates: NSObject, ObservableObject, SPUUpdaterDelegate {
    static let shared = MacUpdates()
    @Published private(set) var allowed = false
    private var controller: SPUStandardUpdaterController?

    func setAllowed(_ value: Bool) {
        guard value != allowed else { return }
        allowed = value
        guard value else { return }
        if controller == nil {
            guard Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") != nil else { return }
            let updater = SPUStandardUpdaterController(startingUpdater: false,
                updaterDelegate: self, userDriverDelegate: nil)
            controller = updater
            updater.startUpdater()
        } else {
            controller?.updater.resetUpdateCycle()
        }
    }

    func updater(_ updater: SPUUpdater, mayPerform updateCheck: SPUUpdateCheck) throws {
        guard allowed else { throw CancellationError() }
    }

    func check() {
        guard allowed else { return }
        controller?.checkForUpdates(nil)
    }
}

struct MacUpdateCommand: View {
    @ObservedObject private var updates = MacUpdates.shared
    var body: some View {
        Button(Locale.preferredLanguages.first?.hasPrefix("zh") == true ? "检查更新…" : "Check for Updates…") {
            updates.check()
        }
        .disabled(!updates.allowed)
    }
}
#endif

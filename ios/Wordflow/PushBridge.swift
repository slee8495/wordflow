import UIKit
import UserNotifications
import WebKit

/**
 푸시 알림과 앱 아이콘 숫자 (2026-12-21 사용자: "아이폰 아이콘에도 숫자로 떠야겠지 종모양의 숫자만큼").

 웹뷰에는 웹 푸시가 없다. 그래서 알림은 APNs 로 받고, 이 파일이 웹앱과 아이폰 사이를 잇는다:

 - 웹앱이 로그인한 뒤 `push-ready` 를 보내면 → 알림 권한을 묻고 APNs 에 등록한다.
 - APNs 가 준 기기 토큰은 웹앱에 넘긴다(`window.__wordflowApnsToken`). 웹앱이 로그인한
   사람 이름으로 서버에 저장한다 — 누구의 기기인지는 웹앱만 안다.
 - 웹앱이 `badge` 를 보내면 → 아이콘 숫자를 종의 안 읽은 수로 맞춘다.
 - 알림을 누르면 → 그 알림의 `url` 페이지를 웹뷰에 연다.
 */
final class PushBridge: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PushBridge()

    weak var webView: WKWebView?
    private var token: String?
    /// 앱이 아직 웹뷰를 띄우기 전에 알림을 눌러 켜졌을 때, 띄운 뒤 열 주소.
    private var pendingURL: URL?

    #if DEBUG
    private let env = "sandbox"
    #else
    private let env = "production"
    #endif

    func attach(_ webView: WKWebView) {
        self.webView = webView
        if let url = pendingURL {
            pendingURL = nil
            webView.load(URLRequest(url: url))
        }
    }

    /// 웹앱에서 온 메시지 (`window.webkit.messageHandlers.wordflow.postMessage`).
    func handle(_ body: Any) {
        guard let msg = body as? [String: Any], let type = msg["type"] as? String else { return }
        switch type {
        case "push-ready":
            requestPermission()
            deliverToken()
        case "badge":
            let count = (msg["count"] as? NSNumber)?.intValue ?? 0
            UNUserNotificationCenter.current().setBadgeCount(max(0, count)) { _ in }
        default:
            break
        }
    }

    private func requestPermission() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { granted, _ in
            guard granted else { return }
            DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    func didRegister(deviceToken: Data) {
        token = deviceToken.map { String(format: "%02x", $0) }.joined()
        deliverToken()
    }

    /// 웹뷰가 새로 페이지를 띄울 때마다 다시 건넨다 — 로그인 전후로 페이지가 바뀌기 때문.
    func deliverToken() {
        guard let token, let webView else { return }
        let js = "window.__wordflowApnsToken={token:'\(token)',env:'\(env)'};"
            + "window.dispatchEvent(new Event('wordflow-apns-token'));"
        DispatchQueue.main.async { webView.evaluateJavaScript(js, completionHandler: nil) }
    }

    // 앱을 보고 있을 때 온 알림도 배너로 보여 준다.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound, .badge])
    }

    // 알림을 누르면 그 페이지로.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let path = response.notification.request.content.userInfo["url"] as? String ?? "/notifications"
        if let url = URL(string: path, relativeTo: Wordflow.homeURL)?.absoluteURL {
            DispatchQueue.main.async {
                if let webView = self.webView {
                    webView.load(URLRequest(url: url))
                } else {
                    self.pendingURL = url
                }
            }
        }
        completionHandler()
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = PushBridge.shared
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushBridge.shared.didRegister(deviceToken: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NSLog("[Wordflow] push registration failed: \(error.localizedDescription)")
    }
}

/// 웹뷰가 메시지 처리기를 강하게 잡아서 생기는 순환 참조를 끊는다.
final class ScriptMessageProxy: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        PushBridge.shared.handle(message.body)
    }
}

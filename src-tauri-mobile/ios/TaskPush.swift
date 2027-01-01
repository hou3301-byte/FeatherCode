import Foundation
import UIKit
import UserNotifications
import ObjectiveC.runtime

@_silgen_name("fc_push_changed")
private func pushChanged(_ text: UnsafePointer<CChar>)

func report(_ text: String) {
    text.withCString { pushChanged($0) }
}

@MainActor var activityPushEnabled = false

private final class TaskPush: NSObject, UNUserNotificationCenterDelegate {
    static let shared = TaskPush()
    func userNotificationCenter(_ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        if response.notification.request.content.categoryIdentifier == "FC_TASK" {
            let key = response.notification.request.content.userInfo["destination"] as? String ?? ""
            report("open:" + key)
        }
        done()
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter,
        willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([])
    }
    func install() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let view = UNNotificationAction(identifier: "FC_VIEW", title: "打开任务中心", options: [.foreground, .authenticationRequired])
        center.setNotificationCategories([UNNotificationCategory(identifier: "FC_TASK", actions: [view], intentIdentifiers: [], options: [])])
    }
    func enable() {
        guard let delegate = UIApplication.shared.delegate, let cls = object_getClass(delegate) else { report("error"); return }
        let success = NSSelectorFromString("application:didRegisterForRemoteNotificationsWithDeviceToken:")
        let failure = NSSelectorFromString("application:didFailToRegisterForRemoteNotificationsWithError:")
        if !class_respondsToSelector(cls, success) {
            let registered: @convention(block) (AnyObject, UIApplication, NSData) -> Void = { _, _, data in
                report((data as Data).map { String(format: "%02x", $0) }.joined())
            }
            class_addMethod(cls, success, imp_implementationWithBlock(registered), "v@:@@")
        }
        if !class_respondsToSelector(cls, failure) {
            let failed: @convention(block) (AnyObject, UIApplication, NSError) -> Void = { _, _, _ in report("error") }
            class_addMethod(cls, failure, imp_implementationWithBlock(failed), "v@:@@")
        }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert,.sound]) { allowed,_ in
            guard allowed else { report("error"); return }
            DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
        }
    }
}

@_cdecl("fc_push_control")
public func controlTaskPush(_ action: Int32) {
    DispatchQueue.main.async {
        if action == 0 { TaskPush.shared.install() }
        if action == 1 { activityPushEnabled = true; TaskPush.shared.enable() }
        if action == 2 { activityPushEnabled = false; UIApplication.shared.unregisterForRemoteNotifications() }
    }
}

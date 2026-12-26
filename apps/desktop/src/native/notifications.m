#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

typedef void (*Completion)(uint32_t, int32_t);

void postNotification(uint32_t token, const char *title, const char *body, Completion complete) {
    @autoreleasepool {
        @try {
            if (!NSBundle.mainBundle.bundleIdentifier.length) {
                complete(token, -1);
                return;
            }
            UNMutableNotificationContent *content = [UNMutableNotificationContent new];
            content.title = [NSString stringWithUTF8String:title];
            content.body = [NSString stringWithUTF8String:body];
            UNNotificationRequest *request =
                [UNNotificationRequest requestWithIdentifier:NSUUID.UUID.UUIDString
                                                    content:content
                                                    trigger:nil];
            [UNUserNotificationCenter.currentNotificationCenter addNotificationRequest:request
                                                               withCompletionHandler:^(NSError *error) {
                complete(token, error ? -1 : 0);
            }];
        } @catch (NSException *exception) {
            complete(token, -1);
        }
    }
}

void notificationPermission(uint32_t token, bool request, Completion complete) {
    @autoreleasepool {
        @try {
            if (!NSBundle.mainBundle.bundleIdentifier.length) {
                complete(token, -1);
                return;
            }
            UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
            if (request) {
                [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert
                                      completionHandler:^(BOOL granted, NSError *error) {
                    complete(token, error ? -1 : 0);
                }];
            } else {
                [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                    complete(token, settings ? (int32_t)settings.authorizationStatus : -1);
                }];
            }
        } @catch (NSException *exception) {
            complete(token, -1);
        }
    }
}

#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

typedef void (*Completion)(uint32_t, int32_t);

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

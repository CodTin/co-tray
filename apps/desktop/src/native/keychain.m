#import <Foundation/Foundation.h>
#import <Security/Security.h>

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
static bool isUnlocked(SecKeychainItemRef item) {
    SecKeychainRef keychain = NULL;
    if (SecKeychainItemCopyKeychain(item, &keychain) != errSecSuccess) return false;
    SecKeychainStatus status = 0;
    OSStatus result = SecKeychainGetStatus(keychain, &status);
    CFRelease(keychain);
    return result == errSecSuccess && (status & kSecUnlockStateStatus);
}

size_t keychainRevision(const char *service, const char *account, char *output, size_t capacity) {
    @autoreleasepool {
        NSDate *start = NSDate.date;
        NSDictionary *query = @{
            (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService: [NSString stringWithUTF8String:service],
            (__bridge id)kSecAttrAccount: [NSString stringWithUTF8String:account],
            (__bridge id)kSecReturnAttributes: @YES,
            (__bridge id)kSecReturnRef: @YES,
            (__bridge id)kSecReturnPersistentRef: @YES,
            (__bridge id)kSecUseAuthenticationUI: (__bridge id)kSecUseAuthenticationUIFail,
        };
        CFTypeRef result = NULL;
        if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &result) != errSecSuccess) return 0;
        NSDictionary *attributes = CFBridgingRelease(result);
        NSDate *modified = attributes[(__bridge id)kSecAttrModificationDate];
        NSData *reference = attributes[(__bridge id)kSecValuePersistentRef];
        SecKeychainItemRef item = (__bridge SecKeychainItemRef)attributes[(__bridge id)kSecValueRef];
        if (!item || !reference.length || !modified || [start timeIntervalSinceDate:modified] < 1 ||
            !isUnlocked(item)) return 0;
        NSTimeInterval timestamp = modified.timeIntervalSinceReferenceDate;
        if (capacity < sizeof(timestamp) + reference.length) return 0;
        memcpy(output, &timestamp, sizeof(timestamp));
        memcpy(output + sizeof(timestamp), reference.bytes, reference.length);
        return sizeof(timestamp) + reference.length;
    }
}
#pragma clang diagnostic pop

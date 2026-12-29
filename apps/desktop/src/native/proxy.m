#import <CFNetwork/CFNetwork.h>
#import <Foundation/Foundation.h>

size_t systemProxyForURL(const char *address, char *output, size_t capacity) {
    @autoreleasepool {
        NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:address]];
        NSDictionary *settings = CFBridgingRelease(CFNetworkCopySystemProxySettings());
        if (!url || !settings) return 0;
        NSArray *routes = CFBridgingRelease(CFNetworkCopyProxiesForURL(
            (__bridge CFURLRef)url, (__bridge CFDictionaryRef)settings));
        NSDictionary *proxy = routes.firstObject;
        NSString *type = proxy[(__bridge id)kCFProxyTypeKey];
        if (![type isEqualToString:(__bridge NSString *)kCFProxyTypeHTTPS] &&
            ![type isEqualToString:(__bridge NSString *)kCFProxyTypeHTTP]) return 0;

        NSString *host = proxy[(__bridge id)kCFProxyHostNameKey];
        NSInteger port = [proxy[(__bridge id)kCFProxyPortNumberKey] integerValue];
        if (!host.length || port < 1 || port > 65535) return 0;
        NSURLComponents *tunnel = [NSURLComponents new];
        tunnel.scheme = @"http";
        tunnel.host = host;
        tunnel.port = @(port);
        NSData *data = [tunnel.string dataUsingEncoding:NSUTF8StringEncoding];
        if (!data.length || data.length > capacity) return 0;
        [data getBytes:output length:data.length];
        return data.length;
    }
}

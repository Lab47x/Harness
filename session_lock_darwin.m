//go:build desktop && darwin && cgo

#import <AppKit/AppKit.h>

extern void harnessLockNotification(void);

@interface HarnessSessionObserver : NSObject
@end

@implementation HarnessSessionObserver
- (void)lock:(NSNotification *)notification {
    harnessLockNotification();
}
@end

static HarnessSessionObserver *observer;

void harnessObserveSession(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        observer = [[HarnessSessionObserver alloc] init];
        NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
        for (NSNotificationName name in @[NSWorkspaceWillSleepNotification,
                                          NSWorkspaceDidWakeNotification,
                                          NSWorkspaceScreensDidSleepNotification,
                                          NSWorkspaceSessionDidResignActiveNotification]) {
            [center addObserver:observer selector:@selector(lock:) name:name object:nil];
        }
        // Some versions also emit this distributed notification on manual lock.
        // Treat it as an additional lock hint only, never as an unlock signal.
        [NSDistributedNotificationCenter.defaultCenter addObserver:observer
            selector:@selector(lock:) name:@"com.apple.screenIsLocked" object:nil
            suspensionBehavior:NSNotificationSuspensionBehaviorDeliverImmediately];
    });
}

void harnessStopSession(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!observer) return;
        [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:observer];
        [NSDistributedNotificationCenter.defaultCenter removeObserver:observer];
#if !__has_feature(objc_arc)
        [observer release];
#endif
        observer = nil;
    });
}

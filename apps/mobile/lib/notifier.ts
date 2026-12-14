// The phone's notifications through expo-notifications (DIP-S11.1 D-2, D-5). Only this file imports
// the module; lib/local-notifications.ts decides what to show and is tested with a stand-in.
// No push token is ever asked for: every notification is made here, on the phone (B-1 (a)).
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { LocalNotification, Notifier, Permission } from './local-notifications';

// Android 8+ shows nothing without a channel.
const ANDROID_CHANNEL = 'requests-and-notices';
let ready: Promise<void> | null = null;

function setUp(): Promise<void> {
  if (!ready) {
    // Shown while Steward is open too, like FlockPulse; no sound.
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
    ready =
      Platform.OS === 'android'
        ? Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
            name: 'Requests and notices',
            importance: Notifications.AndroidImportance.DEFAULT,
          }).then(() => undefined)
        : Promise.resolve();
  }
  return ready;
}

function toPermission(status: string): Permission {
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
}

export const phoneNotifier: Notifier = {
  async permission() {
    return toPermission((await Notifications.getPermissionsAsync()).status);
  },
  async requestPermission() {
    await setUp();
    return toPermission((await Notifications.requestPermissionsAsync()).status);
  },
  async show(notification: LocalNotification) {
    await setUp();
    await Notifications.scheduleNotificationAsync({
      content: {
        title: notification.title,
        body: notification.body,
        data: { ...notification.data },
      },
      // Shown now, not scheduled ahead.
      trigger: Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL } : null,
    });
  },
  async setBadge(count: number) {
    await Notifications.setBadgeCountAsync(Math.max(0, count));
  },
  async dismissAll() {
    await Notifications.dismissAllNotificationsAsync();
  },
};

/** The data of a tapped notification, or null. */
export type TapListener = (data: unknown) => void;

/**
 * Calls `onTap` with the data of a notification the person tapped: one that opened the app from
 * closed (read once, then cleared) and any tapped while it runs. Returns the unsubscribe.
 */
export function listenForTaps(onTap: TapListener): () => void {
  const last = Notifications.getLastNotificationResponse();
  if (last) {
    Notifications.clearLastNotificationResponse();
    onTap(last.notification.request.content.data);
  }
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    onTap(response.notification.request.content.data);
  });
  return () => subscription.remove();
}

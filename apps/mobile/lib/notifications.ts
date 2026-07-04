import { Platform } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Device from "expo-device";
// Type-only import: erased at compile time, so it does NOT load the native
// module at runtime (which is what throws in Expo Go on SDK 53+).
import type * as NotificationsModule from "expo-notifications";

/**
 * Expo Go (the shared sandbox app) dropped the native remote-push module in
 * SDK 53, and simply *importing* `expo-notifications` throws there at load
 * time. So we never statically import it — we lazy-`require` it only when we
 * are NOT in Expo Go (i.e. in a development or production build).
 */
const isExpoGo =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

/** EAS project id — required by the Expo push service to mint a token.
 *  easConfig.projectId is the canonical source in EAS builds; extra.eas.projectId
 *  is the fallback for local dev builds where easConfig may not be populated. */
const projectId = (Constants.easConfig?.projectId as string | undefined)
  ?? (Constants.expoConfig?.extra?.eas?.projectId as string | undefined);

let cached: typeof NotificationsModule | null = null;

/** Loads expo-notifications lazily, or returns null inside Expo Go. */
function loadNotifications(): typeof NotificationsModule | null {
  if (isExpoGo) return null;
  if (!cached) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require("expo-notifications") as typeof NotificationsModule;
  }
  return cached;
}

export function setupNotificationHandler() {
  const Notifications = loadNotifications();
  if (!Notifications) return;

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

export interface OrderTap {
  orderId: string;
  /** True when the notification was a chat message, so the caller should also open the chat sheet. */
  openChat: boolean;
}

/** Pulls the orderId (and notification type) out of a notification's data payload, if present. */
function orderTapFrom(content: { data?: Record<string, unknown> | null }): OrderTap | null {
  const orderId = content.data?.orderId;
  if (typeof orderId !== "string" || orderId.length === 0) return null;
  return { orderId, openChat: content.data?.type === "chat" };
}

/**
 * Subscribes to notification taps. When the user taps an order notification we
 * hand the orderId (and whether it was a chat message) back so the caller can
 * deep-link to the order. Returns an unsubscribe function; no-ops (and returns
 * a noop) inside Expo Go.
 */
export function addOrderTapListener(
  onOrder: (tap: OrderTap) => void,
): () => void {
  const Notifications = loadNotifications();
  if (!Notifications) return () => {};

  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const tap = orderTapFrom(response.notification.request.content);
    if (tap) onOrder(tap);
  });
  return () => sub.remove();
}

/**
 * If the app was cold-started by tapping an order notification, returns that
 * tap once; otherwise null. Lets the caller navigate after launch.
 */
export async function getInitialOrderTap(): Promise<OrderTap | null> {
  const Notifications = loadNotifications();
  if (!Notifications) return null;
  const response = await Notifications.getLastNotificationResponseAsync();
  return response ? orderTapFrom(response.notification.request.content) : null;
}

/**
 * Returns the device's Expo push token, or `null` when push isn't available
 * (Expo Go, simulator, permission denied, or any failure). Never throws — a
 * missing token simply means the caller skips registration.
 */
export async function getExpoPushToken(): Promise<string | null> {
  const Notifications = loadNotifications();

  if (!Notifications || !Device.isDevice || !projectId) {
    if (isExpoGo && __DEV__) {
      console.info(
        "[notifications] Skipping push in Expo Go — use a development build to test push.",
      );
    }
    return null;
  }

  try {
    const { status: existing } = await Notifications.getPermissionsAsync();
    const finalStatus =
      existing === "granted"
        ? existing
        : (await Notifications.requestPermissionsAsync()).status;

    if (finalStatus !== "granted") return null;

    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "default",
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#C9A227",
      });
    }

    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    return token.data;
  } catch (error) {
    console.warn("[notifications] Failed to get push token:", error);
    return null;
  }
}

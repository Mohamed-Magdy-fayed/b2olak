import "../global.css"

import { useEffect } from "react"
import { router, Stack, SplashScreen } from "expo-router"
import { StatusBar } from "expo-status-bar"
import { useFonts } from "expo-font"
import { useMutation } from "@tanstack/react-query"
import { KeyboardProvider } from "react-native-keyboard-controller"
import * as SystemUI from "expo-system-ui"

import { AppAlertProvider } from "@/components/ui/app-alert"
import { SystemBars } from "@/components/system-bars"
import { appFonts } from "@/lib/fonts"
import { I18nApp } from "@/lib/i18n"
import {
  addOrderTapListener,
  getExpoPushToken,
  getInitialOrderTap,
  setupNotificationHandler,
} from "@/lib/notifications"
import { getActiveAccount, getToken } from "@/lib/session"
import { ApiProvider, useTRPC } from "@/lib/trpc"

/** Routes a tapped order notification to the right screen for the role — the
 *  dedicated chat page for a chat message, the order detail screen otherwise. */
async function openOrder(orderId: string, openChat = false) {
  const account = await getActiveAccount()
  if (!account) return
  const base = account.role === "driver" ? "/(driver)" : "/(customer)"
  router.push(`${base}/${openChat ? "chat" : "orders"}/${orderId}` as never)
}

setupNotificationHandler()
void SplashScreen.preventAutoHideAsync()
// Match the root/window background to the app canvas so no white shows through
// the transparent (edge-to-edge) system bars or during keyboard/cold-start
// transitions. Mirrors the charcoal `background` token in tailwind.config.js.
void SystemUI.setBackgroundColorAsync("#0E0E10")

function PushSync() {
  const trpc = useTRPC()
  const register = useMutation(trpc.auth.registerPushToken.mutationOptions())

  useEffect(() => {
    void (async () => {
      const [sessionToken, pushToken] = await Promise.all([
        getToken(),
        getExpoPushToken(),
      ])
      if (sessionToken && pushToken) {
        register.mutate({ token: pushToken })
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Deep-link order notifications: taps while running, and a cold start launched
  // by tapping a notification.
  useEffect(() => {
    void getInitialOrderTap().then((tap) => {
      if (tap) void openOrder(tap.orderId, tap.openChat)
    })
    const unsubscribe = addOrderTapListener((tap) => void openOrder(tap.orderId, tap.openChat))
    return unsubscribe
  }, [])

  return null
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(appFonts)

  useEffect(() => {
    // Hide the splash once fonts resolve — even on error, so we never hang.
    if (fontsLoaded || fontError) void SplashScreen.hideAsync()
  }, [fontsLoaded, fontError])

  if (!fontsLoaded && !fontError) return null

  return (
    <KeyboardProvider navigationBarTranslucent statusBarTranslucent preserveEdgeToEdge>
      <ApiProvider>
        <AppAlertProvider>
          <I18nApp>
            <PushSync />
            <SystemBars />
            <StatusBar style="light" />
            <Stack screenOptions={{ headerShown: false }} />
          </I18nApp>
        </AppAlertProvider>
      </ApiProvider>
    </KeyboardProvider>
  )
}

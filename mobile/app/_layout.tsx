import { useEffect, useMemo } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import { ActivityIndicator, StyleSheet, useColorScheme, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { notificationRunId } from '../src/lib/notifications';
import { NotificationsProvider } from '../src/notifications';
import { SessionProvider, useSession } from '../src/session';
import { type ThemeColors } from '../src/theme';
import { ThemeProvider, useTheme } from '../src/theme-context';

function RootNavigator() {
  const { loading, session } = useSession();
  const segments = useSegments();
  const router = useRouter();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  useEffect(() => {
    if (loading) return;
    const inPair = segments[0] === 'pair';
    if (!session && !inPair) {
      router.replace('/pair');
    } else if (session && inPair) {
      router.replace('/');
    }
  }, [loading, session, segments, router]);

  // Tapping a local alert opens the run it refers to once this phone has a session.
  useEffect(() => {
    if (!session) return;
    let active = true;
    const openResponse = (response: Notifications.NotificationResponse | null) => {
      if (!active || !response) return;
      const runId = notificationRunId(response.notification.request.content.data);
      if (!runId) return;
      router.push({ pathname: '/run/[id]', params: { id: runId } });
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(openResponse);
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) {
          openResponse(response);
          void Notifications.clearLastNotificationResponseAsync().catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, [session, router]);

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
        animation: 'fade',
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="pair" />
      <Stack.Screen name="run/[id]" />
    </Stack>
  );
}

/** StatusBar follows the active theme: light glyphs on dark, dark glyphs on light. */
function ThemedStatusBar() {
  const scheme = useColorScheme();
  return <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />;
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  });
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <SessionProvider>
          <NotificationsProvider>
            <ThemedStatusBar />
            <RootNavigator />
          </NotificationsProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

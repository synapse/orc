import { useEffect, useMemo } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, StyleSheet, useColorScheme, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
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
          <ThemedStatusBar />
          <RootNavigator />
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

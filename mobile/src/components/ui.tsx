import type { ReactElement, ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, spacing } from '../theme';

export function Screen({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.screen, style]}>
      {children}
    </SafeAreaView>
  );
}

export function ScreenScroll({
  children,
  refreshControl,
  contentContainerStyle,
}: {
  children: ReactNode;
  refreshControl?: ReactElement;
  contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  return (
    <Screen>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, contentContainerStyle]}
        refreshControl={refreshControl}
      >
        {children}
      </ScrollView>
    </Screen>
  );
}

export function Card({
  children,
  style,
  onPress,
  accessibilityLabel,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={({ pressed }) => [styles.card, style, pressed && styles.pressed]}
      >
        {children}
      </Pressable>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle}>{children}</Text>
      {right}
    </View>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  busy = false,
  style,
  small = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
  testID?: string;
}) {
  const inactive = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy }}
      style={({ pressed }) => [
        styles.button,
        small && styles.buttonSmall,
        variant === 'primary' && styles.buttonPrimary,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'danger' && styles.buttonDanger,
        variant === 'ghost' && styles.buttonGhost,
        inactive && styles.buttonDisabled,
        pressed && !inactive && styles.pressed,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={variant === 'primary' ? colors.accentText : colors.text} />
      ) : (
        <Text
          style={[
            styles.buttonLabel,
            small && styles.buttonLabelSmall,
            variant === 'primary' && styles.buttonLabelPrimary,
            variant === 'danger' && styles.buttonLabelDanger,
            variant === 'ghost' && styles.buttonLabelGhost,
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function StatusChip({ label, color }: { label: string; color: string }) {
  return (
    <View style={[styles.chip, { borderColor: color }]}>
      <View style={[styles.chipDot, { backgroundColor: color }]} />
      <Text style={[styles.chipLabel, { color }]}>{label}</Text>
    </View>
  );
}

export function Notice({
  children,
  tone = 'info',
  title,
}: {
  children?: ReactNode;
  tone?: 'info' | 'warning' | 'danger' | 'success';
  title?: string;
}) {
  const palette = {
    info: { border: colors.info, bg: 'rgba(88, 166, 255, 0.10)', text: colors.info },
    warning: { border: colors.warning, bg: 'rgba(210, 153, 34, 0.12)', text: colors.warning },
    danger: { border: colors.danger, bg: 'rgba(248, 81, 73, 0.12)', text: colors.danger },
    success: { border: colors.success, bg: 'rgba(63, 185, 80, 0.12)', text: colors.success },
  }[tone];
  return (
    <View style={[styles.notice, { borderColor: palette.border, backgroundColor: palette.bg }]}>
      {title ? <Text style={[styles.noticeTitle, { color: palette.text }]}>{title}</Text> : null}
      {typeof children === 'string' ? <Text style={styles.noticeText}>{children}</Text> : children}
    </View>
  );
}

export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={[styles.notice, { borderColor: colors.danger, backgroundColor: 'rgba(248, 81, 73, 0.12)' }]}>
      <Text style={[styles.noticeTitle, { color: colors.danger }]}>Something went wrong</Text>
      <Text style={styles.noticeText}>{message}</Text>
      {onRetry ? (
        <Button label="Retry" onPress={onRetry} variant="secondary" small style={styles.noticeButton} />
      ) : null}
    </View>
  );
}

export function LoadingView({ label = 'Loading…' }: { label?: string }) {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.accent} />
      <Text style={styles.mutedText}>{label}</Text>
    </View>
  );
}

export function EmptyState({ title, body }: { title: string; body?: string }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {body ? <Text style={styles.emptyBody}>{body}</Text> : null}
    </View>
  );
}

export function MonoText({
  children,
  style,
  selectable = true,
}: {
  children: ReactNode;
  style?: StyleProp<TextStyle>;
  selectable?: boolean;
}) {
  return (
    <Text selectable={selectable} style={[styles.mono, style]}>
      {children}
    </Text>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { flex: 1 },
  scrollContent: { padding: spacing.lg, paddingBottom: spacing.xl * 2, gap: spacing.md },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
  },
  pressed: { opacity: 0.72 },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  sectionTitle: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  button: {
    minHeight: 44,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonSmall: { minHeight: 34, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  buttonPrimary: { backgroundColor: colors.accent },
  buttonSecondary: { backgroundColor: colors.surfaceRaised, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  buttonDanger: { backgroundColor: 'rgba(248, 81, 73, 0.14)', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.danger },
  buttonGhost: { backgroundColor: 'transparent' },
  buttonDisabled: { opacity: 0.45 },
  buttonLabel: { color: colors.text, fontSize: 15, fontWeight: '600' },
  buttonLabelSmall: { fontSize: 13 },
  buttonLabelPrimary: { color: colors.accentText },
  buttonLabelDanger: { color: colors.danger },
  buttonLabelGhost: { color: colors.accent },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    alignSelf: 'flex-start',
  },
  chipDot: { width: 6, height: 6, borderRadius: 3 },
  chipLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  notice: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  noticeTitle: { fontSize: 13, fontWeight: '700' },
  noticeText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  noticeButton: { alignSelf: 'flex-start', marginTop: spacing.xs },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.xl },
  mutedText: { color: colors.muted, fontSize: 14 },
  empty: {
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderStyle: 'dashed',
  },
  emptyTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  emptyBody: { color: colors.muted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  mono: { color: colors.text, fontSize: 12, lineHeight: 17, fontFamily: 'Menlo' },
});

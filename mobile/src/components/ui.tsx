import { useMemo, type ReactElement, type ReactNode } from 'react';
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
import { CircleCheck, CircleExclamationPoint, Info, RefreshCw, TriangleExclamationPoint } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { radius, spacing, tint, type ThemeColors } from '../theme';
import { fonts, useTheme } from '../theme-context';

export function Screen({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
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
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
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
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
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
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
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
  icon,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
  testID?: string;
  icon?: ReactNode;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const inactive = disabled || busy;
  const labelColor = variant === 'primary'
    ? colors.onPrimary
    : variant === 'danger'
      ? colors.onDestructive
      : variant === 'ghost'
        ? colors.text
        : colors.onSecondary;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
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
        <ActivityIndicator size="small" color={labelColor} />
      ) : (
        <View style={styles.buttonRow}>
          {icon ? <View style={styles.buttonIcon}>{icon}</View> : null}
          <Text style={[styles.buttonLabel, small && styles.buttonLabelSmall, { color: labelColor }]}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export function StatusChip({ label, color }: { label: string; color: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={[styles.chip, { borderColor: tint(color, 0.35), backgroundColor: tint(color, 0.12) }]}>
      <View style={[styles.chipDot, { backgroundColor: color }]} />
      <Text style={[styles.chipLabel, { color }]}>{label}</Text>
    </View>
  );
}

const noticeTones = {
  info: { icon: Info, key: 'info' },
  warning: { icon: TriangleExclamationPoint, key: 'warning' },
  danger: { icon: CircleExclamationPoint, key: 'danger' },
  success: { icon: CircleCheck, key: 'success' },
} as const;

export function Notice({
  children,
  tone = 'info',
  title,
}: {
  children?: ReactNode;
  tone?: 'info' | 'warning' | 'danger' | 'success';
  title?: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const accent = tone === 'info'
    ? colors.info
    : tone === 'warning'
      ? colors.warning
      : tone === 'danger'
        ? colors.destructive
        : colors.success;
  const Icon = noticeTones[tone].icon;
  return (
    <View style={[styles.notice, { borderColor: tint(accent, 0.4), backgroundColor: tint(accent, 0.08) }]}>
      <View style={styles.noticeIcon}>
        <Icon size={16} color={accent} />
      </View>
      <View style={styles.noticeBody}>
        {title ? <Text style={[styles.noticeTitle, { color: accent }]}>{title}</Text> : null}
        {typeof children === 'string' ? (
          <Text style={[styles.noticeText, tone === 'danger' && { color: colors.destructive }]}>{children}</Text>
        ) : children}
      </View>
    </View>
  );
}

export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={[styles.notice, { borderColor: tint(colors.destructive, 0.4), backgroundColor: tint(colors.destructive, 0.08) }]}>
      <View style={styles.noticeIcon}>
        <CircleExclamationPoint size={16} color={colors.destructive} />
      </View>
      <View style={styles.noticeBody}>
        <Text style={[styles.noticeTitle, { color: colors.destructive }]}>Something went wrong</Text>
        <Text style={styles.noticeText}>{message}</Text>
        {onRetry ? (
          <Button
            label="Retry"
            onPress={onRetry}
            variant="secondary"
            small
            icon={<RefreshCw size={14} color={colors.onSecondary} />}
            style={styles.noticeButton}
          />
        ) : null}
      </View>
    </View>
  );
}

export function LoadingView({ label = 'Loading…' }: { label?: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.primary} />
      <Text style={styles.mutedText}>{label}</Text>
    </View>
  );
}

export function EmptyState({ title, body, icon }: { title: string; body?: string; icon?: ReactNode }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={styles.empty}>
      {icon ? (
        <View style={styles.emptyIcon}>{icon}</View>
      ) : null}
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
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <Text selectable={selectable} style={[styles.mono, style]}>
      {children}
    </Text>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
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
    pressed: { opacity: 0.8 },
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
      fontWeight: '600',
      letterSpacing: 0.3,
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
    buttonSmall: { minHeight: 36, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
    buttonRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    buttonIcon: { alignItems: 'center', justifyContent: 'center' },
    buttonPrimary: { backgroundColor: colors.primary },
    buttonSecondary: { backgroundColor: colors.secondary },
    buttonDanger: { backgroundColor: colors.destructiveSolid },
    buttonGhost: { backgroundColor: 'transparent' },
    buttonDisabled: { opacity: 0.5 },
    buttonLabel: { fontSize: 14, fontWeight: '500' },
    buttonLabelSmall: { fontSize: 13 },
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
    chipLabel: { fontSize: 11, fontWeight: '600', letterSpacing: 0.2 },
    notice: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.sm + 2,
      padding: spacing.md,
    },
    noticeIcon: { marginTop: 1 },
    noticeBody: { flex: 1, gap: spacing.xs },
    noticeTitle: { fontSize: 13, fontWeight: '600' },
    noticeText: { color: colors.muted, fontSize: 13, lineHeight: 19 },
    noticeButton: { alignSelf: 'flex-start', marginTop: spacing.xs },
    loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.xl },
    mutedText: { color: colors.muted, fontSize: 13 },
    empty: {
      padding: spacing.xl,
      alignItems: 'center',
      gap: spacing.xs,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderStyle: 'dashed',
    },
    emptyIcon: {
      width: 40,
      height: 40,
      borderRadius: radius.sm,
      backgroundColor: colors.fill,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing.xs,
    },
    emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '500' },
    emptyBody: { color: colors.muted, fontSize: 13, textAlign: 'center', lineHeight: 19 },
    mono: { color: colors.text, fontSize: 12, lineHeight: 17, fontFamily: fonts.mono },
  });
}

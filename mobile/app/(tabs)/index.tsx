import { useCallback, useMemo } from 'react';
import { useRouter } from 'expo-router';
import { ChevronRight, ListChecks, Activity, ShieldExclamationPoint, WifiOff } from 'lucide-react-native';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { RunCard } from '../../src/components/RunCard';
import { EmptyState, ErrorNotice, ScreenScroll, SectionTitle } from '../../src/components/ui';
import { useActiveRuns, useRecentRuns } from '../../src/hooks/useRuns';
import { useNow } from '../../src/hooks/useNow';
import { connectionState } from '../../src/lib/connection';
import type { ApprovalBanner } from '../../src/lib/polling';
import { formatClock } from '../../src/lib/time';
import { useSession } from '../../src/session';
import { radius, spacing, tint, type ThemeColors } from '../../src/theme';
import { useTheme } from '../../src/theme-context';

export default function RunsScreen() {
  const router = useRouter();
  const { api, requireReauth, session } = useSession();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const active = useActiveRuns(api, requireReauth);
  const recent = useRecentRuns(api, requireReauth);
  const now = useNow(1000);

  const { refresh: refreshActive, loading: activeLoading, runs: activeRuns } = active;
  const { refresh: refreshRecent, loading: recentLoading, runs: recentRuns } = recent;
  const refreshAll = useCallback(async () => {
    await Promise.all([refreshActive(), refreshRecent()]);
  }, [refreshActive, refreshRecent]);

  const openRun = useCallback((runId: string, project: string, nodeId?: string) => {
    router.push({
      pathname: '/run/[id]',
      params: { id: runId, project, ...(nodeId ? { node: nodeId } : {}) },
    });
  }, [router]);

  const loading = activeLoading || recentLoading;
  const error = active.error ?? recent.error;
  const empty = activeRuns.length === 0 && recentRuns.length === 0 && active.banners.length === 0;
  const connectedHost = session?.baseUrl.replace(/^http:\/\//, '') ?? '';
  const activeLast = active.lastUpdatedAt;
  const recentLast = recent.lastUpdatedAt;
  const lastUpdatedAt = activeLast !== null && recentLast !== null
    ? Math.max(activeLast, recentLast)
    : activeLast ?? recentLast;
  const connection = connectionState({ error, lastUpdatedAt, now });
  const subtitle = !connectedHost
    ? 'Local Orc companion'
    : connection.kind === 'disconnected'
      ? `Disconnected from ${connectedHost}`
      : connection.kind === 'connecting'
        ? `Connecting to ${connectedHost}…`
        : `Connected to ${connectedHost}`;

  return (
    <ScreenScroll
      refreshControl={(
        <RefreshControl
          refreshing={active.refreshing || recent.refreshing}
          onRefresh={() => { void refreshAll(); }}
          tintColor={colors.primary}
        />
      )}
    >
      <View style={styles.pageHeader}>
        <View>
          <Text style={styles.pageTitle}>Runs</Text>
          <Text style={styles.pageSubtitle}>{subtitle}</Text>
        </View>
      </View>

      {connection.kind === 'disconnected' ? (
        <View testID="connection-banner" accessibilityRole="alert" style={styles.connectionBanner}>
          <WifiOff size={16} color={colors.warning} />
          <View style={styles.connectionBannerBody}>
            <Text style={styles.connectionBannerTitle}>
              {connectedHost ? `Disconnected from ${connectedHost}` : 'Disconnected'}
            </Text>
            <Text style={styles.connectionBannerText}>
              {connection.lastSeen ? `Last seen ${connection.lastSeen}. Retrying…` : 'No answer yet. Retrying…'}
            </Text>
          </View>
        </View>
      ) : null}

      {error ? <ErrorNotice message={error} onRetry={() => { void refreshAll(); }} /> : null}

      {active.banners.length > 0 ? (
        <View style={styles.section}>
          <SectionTitle>Needs attention</SectionTitle>
          <View style={styles.gap}>
            {active.banners.map((banner) => (
              <ApprovalBannerCard
                key={`${banner.runId}/${banner.nodeId}`}
                banner={banner}
                onPress={() => openRun(banner.runId, banner.projectName, banner.nodeId)}
              />
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <SectionTitle>Active runs</SectionTitle>
        {activeRuns.length === 0 ? (
          activeLoading
            ? <Text style={styles.muted}>Loading active runs…</Text>
            : (
              <EmptyState
                title="No active runs"
                body="Runs started on the desktop or from this phone appear here while they run."
                icon={<Activity size={20} color={colors.muted} />}
              />
            )
        ) : (
          <View style={styles.gap}>
            {activeRuns.map((run) => (
              <RunCard key={run.id} run={run} now={now} onPress={() => openRun(run.id, run.projectName)} />
            ))}
          </View>
        )}
      </View>

      <View style={styles.section}>
        <SectionTitle>Recent runs</SectionTitle>
        {recentRuns.length === 0 ? (
          recentLoading
            ? <Text style={styles.muted}>Loading recent runs…</Text>
            : (
              <EmptyState
                title="No recent runs"
                body="Finished runs appear here. Pull down to refresh."
                icon={<ListChecks size={20} color={colors.muted} />}
              />
            )
        ) : (
          <View style={styles.gap}>
            {recentRuns.map((run) => (
              <RunCard key={run.id} run={run} now={now} onPress={() => openRun(run.id, run.projectName)} />
            ))}
          </View>
        )}
      </View>

      {empty && !loading && !error ? (
        <Text style={styles.footerHint}>Waiting for Orc on your desktop…</Text>
      ) : null}
    </ScreenScroll>
  );
}

function ApprovalBannerCard({ banner, onPress }: { banner: ApprovalBanner; onPress: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Waiting for your approval: ${banner.workflowName}`}
      testID="approval-banner"
      style={({ pressed }) => [styles.banner, pressed && styles.bannerPressed]}
    >
      <View style={styles.bannerBadge}>
        <ShieldExclamationPoint size={12} color={colors.warning} />
        <Text style={styles.bannerBadgeText}>WAITING FOR YOUR APPROVAL</Text>
      </View>
      <Text style={styles.bannerTitle}>{banner.workflowName}</Text>
      <Text style={styles.bannerMeta}>
        {banner.projectName} · started {formatClock(banner.startedAt)}
      </Text>
      <View style={styles.bannerAction}>
        <Text style={styles.bannerActionText}>Review approval</Text>
        <ChevronRight size={14} color={colors.primary} />
      </View>
    </Pressable>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    pageHeader: { marginBottom: spacing.xs },
    pageTitle: { color: colors.text, fontSize: 22, fontWeight: '600' },
    pageSubtitle: { color: colors.muted, fontSize: 13, marginTop: 2 },
    section: { gap: spacing.sm },
    gap: { gap: spacing.sm },
    muted: { color: colors.muted, fontSize: 13 },
    footerHint: { color: colors.faint, fontSize: 12, textAlign: 'center', marginTop: spacing.sm },
    connectionBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.sm,
      backgroundColor: tint(colors.warning, 0.08),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tint(colors.warning, 0.4),
      borderRadius: radius.md,
      padding: spacing.md,
    },
    connectionBannerBody: { flex: 1, gap: 2 },
    connectionBannerTitle: { color: colors.warning, fontSize: 13, fontWeight: '600' },
    connectionBannerText: { color: colors.muted, fontSize: 12, lineHeight: 17 },
    banner: {
      backgroundColor: tint(colors.warning, 0.08),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tint(colors.warning, 0.4),
      borderRadius: radius.md,
      padding: spacing.md,
      gap: spacing.xs,
    },
    bannerPressed: { opacity: 0.8 },
    bannerBadge: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    bannerBadgeText: { color: colors.warning, fontSize: 10, fontWeight: '700', letterSpacing: 0.6 },
    bannerTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
    bannerMeta: { color: colors.muted, fontSize: 12 },
    bannerAction: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: spacing.xs },
    bannerActionText: { color: colors.primary, fontSize: 13, fontWeight: '600' },
  });
}

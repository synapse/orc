import { useCallback } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { RunCard } from '../../src/components/RunCard';
import { EmptyState, ErrorNotice, ScreenScroll, SectionTitle } from '../../src/components/ui';
import { useActiveRuns, useRecentRuns } from '../../src/hooks/useRuns';
import { useNow } from '../../src/hooks/useNow';
import type { ApprovalBanner } from '../../src/lib/polling';
import { formatClock } from '../../src/lib/time';
import { useSession } from '../../src/session';
import { colors, radius, spacing } from '../../src/theme';

export default function RunsScreen() {
  const router = useRouter();
  const { api, requireReauth, session } = useSession();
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

  return (
    <ScreenScroll
      refreshControl={<RefreshControl refreshing={active.refreshing || recent.refreshing} onRefresh={() => { void refreshAll(); }} tintColor={colors.accent} />}
    >
      <View style={styles.pageHeader}>
        <View>
          <Text style={styles.pageTitle}>Runs</Text>
          <Text style={styles.pageSubtitle}>{connectedHost ? `Connected to ${connectedHost}` : 'Local Orc companion'}</Text>
        </View>
      </View>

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
            : <EmptyState title="No active runs" body="Runs started on the desktop or from this phone appear here while they run." />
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
            : <EmptyState title="No recent runs" body="Finished runs appear here. Pull down to refresh." />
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
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Waiting for your approval: ${banner.workflowName}`}
      testID="approval-banner"
      style={({ pressed }) => [styles.banner, pressed && { opacity: 0.78 }]}
    >
      <View style={styles.bannerBadge}>
        <Text style={styles.bannerBadgeText}>WAITING FOR YOUR APPROVAL</Text>
      </View>
      <Text style={styles.bannerTitle}>{banner.workflowName}</Text>
      <Text style={styles.bannerMeta}>
        {banner.projectName} · started {formatClock(banner.startedAt)}
      </Text>
      <Text style={styles.bannerAction}>Review approval →</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pageHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: spacing.xs },
  pageTitle: { color: colors.text, fontSize: 26, fontWeight: '700' },
  pageSubtitle: { color: colors.muted, fontSize: 13, marginTop: 2 },
  section: { gap: spacing.xs },
  gap: { gap: spacing.sm },
  muted: { color: colors.muted, fontSize: 13 },
  banner: {
    backgroundColor: 'rgba(210, 153, 34, 0.12)',
    borderWidth: 1,
    borderColor: colors.warning,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 4,
  },
  bannerBadge: { alignSelf: 'flex-start' },
  bannerBadgeText: { color: colors.warning, fontSize: 10, fontWeight: '800', letterSpacing: 0.7 },
  bannerTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  bannerMeta: { color: colors.muted, fontSize: 12 },
  bannerAction: { color: colors.warning, fontSize: 13, fontWeight: '600', marginTop: spacing.xs },
  footerHint: { color: colors.faint, fontSize: 12, textAlign: 'center', marginTop: spacing.md },
});

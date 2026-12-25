import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Card, EmptyState, ErrorNotice, ScreenScroll, SectionTitle } from '../../src/components/ui';
import { useProjects } from '../../src/hooks/useProjects';
import { useSession } from '../../src/session';
import { colors, spacing } from '../../src/theme';

export default function WorkflowsScreen() {
  const { api, requireReauth } = useSession();
  const { projects, loading, refreshing, error, refresh } = useProjects(api, requireReauth);

  return (
    <ScreenScroll
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} tintColor={colors.accent} />}
    >
      <View style={styles.pageHeader}>
        <Text style={styles.pageTitle}>Workflows</Text>
        <Text style={styles.pageSubtitle}>Projects synced from Orc on your desktop</Text>
      </View>

      {error ? <ErrorNotice message={error} onRetry={() => { void refresh(); }} /> : null}

      {loading && projects.length === 0 ? (
        <Text style={styles.muted}>Loading workflows…</Text>
      ) : projects.length === 0 && !error ? (
        <EmptyState title="No workflows" body="Open a workflow in Orc on your desktop, then pull down to refresh." />
      ) : (
        projects.map((project) => (
          <View key={project.id} style={styles.project}>
            <SectionTitle>{project.name}</SectionTitle>
            <Text style={styles.cwd} numberOfLines={1}>{project.cwd}</Text>
            <Card style={styles.workflowList}>
              {project.workflows.length === 0 ? (
                <Text style={styles.muted}>No workflows in this project.</Text>
              ) : (
                project.workflows.map((workflow, index) => (
                  <View key={workflow.id} style={[styles.workflowRow, index > 0 && styles.workflowRowBorder]}>
                    <Text style={styles.workflowName}>{workflow.name}</Text>
                  </View>
                ))
              )}
            </Card>
          </View>
        ))
      )}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  pageHeader: { marginBottom: spacing.xs },
  pageTitle: { color: colors.text, fontSize: 26, fontWeight: '700' },
  pageSubtitle: { color: colors.muted, fontSize: 13, marginTop: 2 },
  project: { gap: 2 },
  cwd: { color: colors.faint, fontSize: 12, marginBottom: spacing.xs },
  workflowList: { paddingVertical: spacing.xs, gap: 0 },
  workflowRow: { paddingVertical: spacing.md },
  workflowRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  workflowName: { color: colors.text, fontSize: 15, fontWeight: '500' },
  muted: { color: colors.muted, fontSize: 13 },
});

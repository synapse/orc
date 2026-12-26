import { useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { ChevronRight, Workflow } from 'lucide-react-native';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { RunSheet } from '../../src/components/RunSheet';
import { Card, EmptyState, ErrorNotice, ScreenScroll, SectionTitle } from '../../src/components/ui';
import { useProjects } from '../../src/hooks/useProjects';
import { useSession } from '../../src/session';
import { spacing, type ThemeColors } from '../../src/theme';
import { fonts, useTheme } from '../../src/theme-context';

interface SelectedWorkflow {
  id: string;
  name: string;
  projectName: string;
}

export default function WorkflowsScreen() {
  const router = useRouter();
  const { api, requireReauth } = useSession();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { projects, loading, refreshing, error, refresh } = useProjects(api, requireReauth);
  const [selected, setSelected] = useState<SelectedWorkflow | null>(null);

  const handleStarted = (runId: string, projectName: string) => {
    const workflow = selected;
    setSelected(null);
    router.push({
      pathname: '/run/[id]',
      params: {
        id: runId,
        project: projectName,
        ...(workflow ? { workflow: workflow.name } : {}),
      },
    });
  };

  return (
    <>
      <ScreenScroll
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { void refresh(); }}
            tintColor={colors.primary}
          />
        )}
      >
        <View style={styles.pageHeader}>
          <Text style={styles.pageTitle}>Workflows</Text>
          <Text style={styles.pageSubtitle}>Tap a workflow to start a run from this phone</Text>
        </View>

        {error ? <ErrorNotice message={error} onRetry={() => { void refresh(); }} /> : null}

        {loading && projects.length === 0 ? (
          <Text style={styles.muted}>Loading workflows…</Text>
        ) : projects.length === 0 && !error ? (
          <EmptyState
            title="No workflows"
            body="Open a workflow in Orc on your desktop, then pull down to refresh."
            icon={<Workflow size={20} color={colors.muted} />}
          />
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
                    <Pressable
                      key={workflow.id}
                      onPress={() => setSelected({ id: workflow.id, name: workflow.name, projectName: project.name })}
                      accessibilityRole="button"
                      accessibilityLabel={`Start ${workflow.name}`}
                      testID={`workflow-row-${workflow.id}`}
                      style={({ pressed }) => [
                        styles.workflowRow,
                        index > 0 && styles.workflowRowBorder,
                        pressed && styles.rowPressed,
                      ]}
                    >
                      <Workflow size={16} color={colors.muted} />
                      <Text style={styles.workflowName} numberOfLines={1}>{workflow.name}</Text>
                      <View style={styles.workflowAction}>
                        <Text style={styles.workflowActionText}>Start</Text>
                        <ChevronRight size={14} color={colors.primary} />
                      </View>
                    </Pressable>
                  ))
                )}
              </Card>
            </View>
          ))
        )}
      </ScreenScroll>

      <RunSheet
        visible={selected !== null}
        workflowId={selected?.id ?? null}
        workflowName={selected?.name ?? ''}
        projectName={selected?.projectName ?? ''}
        onClose={() => setSelected(null)}
        onStarted={handleStarted}
      />
    </>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    pageHeader: { marginBottom: spacing.xs },
    pageTitle: { color: colors.text, fontSize: 22, fontWeight: '600' },
    pageSubtitle: { color: colors.muted, fontSize: 13, marginTop: 2 },
    project: { gap: 2 },
    cwd: { color: colors.faint, fontSize: 11, fontFamily: fonts.mono, marginBottom: spacing.xs },
    workflowList: { paddingVertical: spacing.xs, gap: 0 },
    workflowRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.md,
    },
    rowPressed: { opacity: 0.8 },
    workflowRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    workflowName: { color: colors.text, fontSize: 15, fontWeight: '500', flex: 1 },
    workflowAction: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    workflowActionText: { color: colors.primary, fontSize: 12, fontWeight: '600' },
    muted: { color: colors.muted, fontSize: 13 },
  });
}

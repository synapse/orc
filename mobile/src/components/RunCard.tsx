import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { RunSummary } from '../contract';
import { formatClock, formatElapsed, runStatusLabel } from '../lib/time';
import { runStatusColor, spacing, type ThemeColors } from '../theme';
import { useTheme } from '../theme-context';
import { Card, StatusChip } from './ui';

export function RunCard({ run, now, onPress }: { run: RunSummary; now: number; onPress: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <Card onPress={onPress} accessibilityLabel={`Open run ${run.workflowName}`}>
      <View style={styles.topRow}>
        <View style={styles.titles}>
          <Text style={styles.name} numberOfLines={2}>{run.workflowName}</Text>
          <Text style={styles.project} numberOfLines={1}>{run.projectName}</Text>
        </View>
        <StatusChip label={runStatusLabel(run.status)} color={runStatusColor(run.status, colors)} />
      </View>
      <View style={styles.metaRow}>
        <Text style={styles.meta}>
          {run.status === 'running'
            ? `Running · ${formatElapsed(run.startedAt, undefined, now)}`
            : run.finishedAt
              ? `${formatClock(run.startedAt)} · ${formatElapsed(run.startedAt, run.finishedAt, now)} elapsed`
              : `Started ${formatClock(run.startedAt)}`}
        </Text>
      </View>
      {run.error ? <Text style={styles.error} numberOfLines={2}>{run.error}</Text> : null}
    </Card>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
    titles: { flex: 1, gap: 2 },
    name: { color: colors.text, fontSize: 15, fontWeight: '600' },
    project: { color: colors.muted, fontSize: 12 },
    metaRow: { marginTop: spacing.sm, flexDirection: 'row', alignItems: 'center' },
    meta: { color: colors.faint, fontSize: 12 },
    error: { color: colors.destructive, fontSize: 12, marginTop: spacing.xs },
  });
}

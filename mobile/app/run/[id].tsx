import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, Alert, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ChevronLeft, Clock, Inbox, Square } from 'lucide-react-native';
import { NodeSheet } from '../../src/components/NodeSheet';
import { Button, EmptyState, ErrorNotice, MonoText, Notice, Screen, ScreenScroll, StatusChip } from '../../src/components/ui';
import { useNow } from '../../src/hooks/useNow';
import { useRun } from '../../src/hooks/useRun';
import { isUnauthorizedError, userMessageForError } from '../../src/lib/api';
import { formatNodeDuration, formatClock, formatElapsed, nodeStatusLabel, runStatusLabel } from '../../src/lib/time';
import { timelineNodes, type TimelineNode } from '../../src/lib/run-view';
import { useSession } from '../../src/session';
import { nodeStatusColor, radius, runStatusColor, spacing, type ThemeColors } from '../../src/theme';
import { fonts, useTheme } from '../../src/theme-context';

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function RunDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string; project?: string; node?: string }>();
  const runId = firstParam(params.id);
  const projectParam = firstParam(params.project) ?? '';
  const nodeParam = firstParam(params.node);
  const { api, requireReauth } = useSession();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { detail, tail, loading, refreshing, error, refresh } = useRun(api, runId, requireReauth);
  const now = useNow(1000);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(nodeParam ?? null);
  const [resolvedProject, setResolvedProject] = useState(projectParam);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const activeRunIdRef = useRef(runId);
  activeRunIdRef.current = runId;

  useEffect(() => () => { mountedRef.current = false; }, []);

  useEffect(() => {
    setSelectedNodeId(nodeParam ?? null);
  }, [nodeParam]);

  useEffect(() => {
    setCancelError(null);
    setCancelling(false);
  }, [runId]);

  useEffect(() => {
    setResolvedProject(projectParam);
  }, [projectParam, runId]);

  const workflowId = detail?.run.workflowId;
  useEffect(() => {
    if (projectParam || !api || !workflowId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await api.projects();
        if (cancelled) return;
        const project = response.projects.find((item) => item.workflows.some((workflow) => workflow.id === workflowId));
        if (project) setResolvedProject(project.name);
      } catch (caught) {
        if (!cancelled && isUnauthorizedError(caught)) requireReauth();
      }
    })();
    return () => { cancelled = true; };
  }, [api, projectParam, workflowId, requireReauth]);

  const rows = useMemo(
    () => (detail ? timelineNodes(detail.run, detail.order) : []),
    [detail],
  );

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const performCancel = async (id: string) => {
    if (!api) return;
    const isCurrent = () => mountedRef.current && activeRunIdRef.current === id;
    if (!isCurrent()) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await api.cancelRun(id);
      if (!isCurrent()) return;
      await refresh();
    } catch (caught) {
      if (!isCurrent()) return;
      if (isUnauthorizedError(caught)) requireReauth();
      setCancelError(userMessageForError(caught));
    } finally {
      if (isCurrent()) setCancelling(false);
    }
  };

  const confirmCancel = (id: string) => {
    Alert.alert(
      'Cancel this run?',
      'Orc will stop this run. Nodes that already finished keep their results.',
      [
        { text: 'Keep running', style: 'cancel' },
        { text: 'Stop run', style: 'destructive', onPress: () => { void performCancel(id); } },
      ],
    );
  };

  const selectedRow = selectedNodeId ? rows.find((row) => row.id === selectedNodeId) : undefined;

  if (!runId) {
    return (
      <Screen style={styles.center}>
        <EmptyState title="Run not found" body="This run link is missing an id." icon={<Inbox size={20} color={colors.muted} />} />
      </Screen>
    );
  }

  if (!detail) {
    return (
      <Screen style={styles.plain}>
        <View style={styles.topBar}>
          <BackButton onPress={goBack} />
        </View>
        <View style={styles.center}>
          {loading ? (
            <ActivityIndicator color={colors.primary} />
          ) : error ? (
            <View style={styles.padded}>
              <ErrorNotice message={error} onRetry={() => { void refresh(); }} />
            </View>
          ) : (
            <EmptyState title="Run unavailable" body="Pull back and try opening the run again." icon={<Inbox size={20} color={colors.muted} />} />
          )}
        </View>
      </Screen>
    );
  }

  const { run } = detail;
  const statusColor = runStatusColor(run.status, colors);
  const timelineDuration = formatElapsed(run.startedAt, run.finishedAt, now);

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
        <View style={styles.topBar}>
          <BackButton onPress={goBack} />
        </View>

        <View style={styles.header}>
          <Text style={styles.workflowName}>{run.snapshot.name}</Text>
          {resolvedProject ? <Text style={styles.projectName}>{resolvedProject}</Text> : null}
          <View style={styles.statusRow}>
            <StatusChip label={runStatusLabel(run.status)} color={statusColor} />
            <Text style={styles.elapsed}>
              {run.status === 'running'
                ? `Running for ${timelineDuration}`
                : run.finishedAt
                  ? `${formatClock(run.startedAt)} → ${formatClock(run.finishedAt)} (${timelineDuration})`
                  : `Started ${formatClock(run.startedAt)}`}
            </Text>
          </View>
          {run.status === 'running' ? (
            <View style={styles.cancelRow}>
              <Button
                label="Cancel run"
                onPress={() => confirmCancel(run.id)}
                variant="danger"
                small
                disabled={cancelling}
                busy={cancelling}
                testID="cancel-run-button"
                icon={<Square size={12} color={colors.onDestructive} />}
              />
            </View>
          ) : null}
        </View>

        {cancelError ? <Notice tone="danger" title="Could not cancel run">{cancelError}</Notice> : null}
        {error ? <ErrorNotice message={error} onRetry={() => { void refresh(); }} /> : null}
        {run.error ? (
          <Notice tone="danger" title="Run error">
            <MonoText style={styles.runError}>{run.error}</MonoText>
          </Notice>
        ) : null}
        {tail.historyTruncated ? (
          <Notice tone="warning">
            Some earlier events were truncated by the desktop log cap. This timeline shows the latest events.
          </Notice>
        ) : null}

        <Text style={styles.sectionTitle}>Node timeline</Text>
        <View style={styles.timeline}>
          {rows.map((row, index) => (
            <TimelineRow
              key={row.id}
              row={row}
              now={now}
              isLast={index === rows.length - 1}
              onPress={() => setSelectedNodeId(row.id)}
            />
          ))}
        </View>
      </ScreenScroll>

      <NodeSheet
        visible={selectedNodeId !== null}
        nodeId={selectedNodeId}
        run={run}
        row={selectedRow}
        events={tail.events}
        historyTruncated={tail.historyTruncated}
        now={now}
        onClose={() => setSelectedNodeId(null)}
        onApprovalSubmitted={() => {
          setSelectedNodeId(null);
          void refresh();
        }}
      />
    </>
  );
}

/** Shared back control; the accessible label keeps Maestro and VoiceOver on "Back to runs". */
function BackButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Back to runs" style={styles.backButton}>
      <ChevronLeft size={18} color={colors.primary} />
      <Text style={styles.backLabel}>Runs</Text>
    </Pressable>
  );
}

function TimelineRow({
  row,
  now,
  isLast,
  onPress,
}: {
  row: TimelineNode;
  now: number;
  isLast: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const color = nodeStatusColor(row.status, colors);
  const duration = formatNodeDuration(row.node, now);
  const waiting = row.node?.waiting;
  const approvalWaiting = !!waiting && waiting.kind !== 'stopped';
  return (
    <View style={styles.timelineRow}>
      <View style={styles.rail}>
        <View style={[styles.dot, { backgroundColor: color }]} />
        {!isLast ? <View style={styles.railLine} /> : null}
      </View>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${row.name}, ${nodeStatusLabel(row.status)}`}
        testID={`run-node-${row.id}`}
        style={({ pressed }) => [styles.nodeCard, pressed && styles.nodeCardPressed]}
      >
        <View style={styles.nodeTopRow}>
          <Text style={styles.nodeName} numberOfLines={2}>{row.name}</Text>
          <StatusChip label={nodeStatusLabel(row.status)} color={color} />
        </View>
        <View style={styles.nodeMetaRow}>
          <Text style={styles.nodeType}>{row.type}</Text>
          {duration ? <Text style={styles.nodeDuration}>{duration}</Text> : null}
        </View>
        {waiting ? (
          <View style={[styles.waitingBox, { borderLeftColor: approvalWaiting ? colors.warning : colors.info }]}>
            <View style={styles.waitingLabelRow}>
              <Clock size={13} color={approvalWaiting ? colors.warning : colors.info} />
              <Text style={[styles.waitingLabel, { color: approvalWaiting ? colors.warning : colors.info }]}>
                {approvalWaiting ? 'Waiting for your approval' : 'Stopped'}
              </Text>
            </View>
            {waiting.message ? <Text style={styles.waitingMessage}>{waiting.message}</Text> : null}
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    plain: { flex: 1 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    padded: { padding: spacing.lg, alignSelf: 'stretch' },
    topBar: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.xs },
    backButton: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: spacing.xs, paddingRight: spacing.sm },
    backLabel: { color: colors.primary, fontSize: 15, fontWeight: '600' },
    header: { gap: spacing.xs, marginBottom: spacing.xs },
    workflowName: { color: colors.text, fontSize: 22, fontWeight: '600' },
    projectName: { color: colors.muted, fontSize: 14 },
    statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap', marginTop: spacing.xs },
    cancelRow: { flexDirection: 'row', marginTop: spacing.xs },
    elapsed: { color: colors.muted, fontSize: 12 },
    runError: { color: colors.destructive },
    sectionTitle: {
      color: colors.muted,
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 0.3,
      textTransform: 'uppercase',
      marginTop: spacing.sm,
    },
    timeline: { gap: 0 },
    timelineRow: { flexDirection: 'row', gap: spacing.sm },
    rail: { width: 16, alignItems: 'center', paddingTop: spacing.lg },
    dot: { width: 10, height: 10, borderRadius: 5 },
    railLine: { flex: 1, width: 1.5, backgroundColor: colors.border, marginTop: 4 },
    nodeCard: {
      flex: 1,
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      padding: spacing.md,
      marginBottom: spacing.sm,
      gap: spacing.xs,
    },
    nodeCardPressed: { opacity: 0.8 },
    nodeTopRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm },
    nodeName: { color: colors.text, fontSize: 15, fontWeight: '600', flex: 1 },
    nodeMetaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    nodeType: { color: colors.faint, fontSize: 12, fontFamily: fonts.mono },
    nodeDuration: { color: colors.faint, fontSize: 12 },
    waitingBox: {
      marginTop: spacing.xs,
      borderLeftWidth: 2,
      paddingLeft: spacing.sm,
      gap: 2,
    },
    waitingLabelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    waitingLabel: { fontSize: 12, fontWeight: '700' },
    waitingMessage: { color: colors.text, fontSize: 13, lineHeight: 18 },
  });
}

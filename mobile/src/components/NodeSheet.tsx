import { useMemo } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { X } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NodeRun, RunEvent, RunRecord } from '../contract';
import {
  formatLogText,
  formatRecordEntries,
  isApprovalWaiting,
  isStoppedWaiting,
  nodeLogEvents,
  type TimelineNode,
} from '../lib/run-view';
import { formatNodeDuration, nodeStatusLabel } from '../lib/time';
import { nodeStatusColor, radius, spacing, tint, type ThemeColors } from '../theme';
import { fonts, useTheme } from '../theme-context';
import { ApprovalControls } from './ApprovalControls';
import { Button, MonoText, Notice, StatusChip } from './ui';

export interface NodeSheetProps {
  visible: boolean;
  nodeId: string | null;
  run: RunRecord;
  row: TimelineNode | undefined;
  events: RunEvent[];
  historyTruncated: boolean;
  now: number;
  onClose: () => void;
  onApprovalSubmitted: () => void;
}

export function NodeSheet({
  visible,
  nodeId,
  run,
  row,
  events,
  historyTruncated,
  now,
  onClose,
  onApprovalSubmitted,
}: NodeSheetProps) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const node: NodeRun | undefined = nodeId ? row?.node ?? run.nodes[nodeId] : undefined;
  const nodeEvents = nodeId ? nodeLogEvents(events, nodeId) : [];
  const logText = formatLogText(nodeEvents);
  const duration = formatNodeDuration(node, now);
  const waiting = node?.waiting;
  const approvalWaiting = isApprovalWaiting(node);
  const stoppedWaiting = isStoppedWaiting(node);
  const inputs = formatRecordEntries(node?.inputs);
  const outputs = formatRecordEntries(node?.outputs);

  return (
    <Modal visible={visible && nodeId !== null} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close node details" />
        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <View style={styles.sheetTitleBlock}>
              <Text style={styles.sheetTitle} numberOfLines={2}>{row?.name ?? nodeId ?? 'Node'}</Text>
              <View style={styles.sheetMetaRow}>
                <Text style={styles.nodeType}>{row?.type ?? 'node'}</Text>
                {node ? (
                  <StatusChip label={nodeStatusLabel(node.status)} color={nodeStatusColor(node.status, colors)} />
                ) : (
                  <StatusChip label="Not started" color={colors.muted} />
                )}
                {duration ? <Text style={styles.duration}>{duration}</Text> : null}
              </View>
            </View>
            <Button
              label="Close"
              onPress={onClose}
              variant="ghost"
              small
              icon={<X size={14} color={colors.muted} />}
            />
          </View>

          <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
            {waiting ? (
              <Notice tone={stoppedWaiting ? 'info' : 'warning'} title={approvalWaiting ? 'Waiting for approval' : 'Stopped'}>
                {waiting.message || 'This node is waiting.'}
              </Notice>
            ) : null}

            {approvalWaiting && nodeId ? (
              <ApprovalControls
                runId={run.id}
                nodeId={nodeId}
                form={waiting?.form}
                onSubmitted={onApprovalSubmitted}
              />
            ) : null}

            {node?.error ? (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Error</Text>
                <View style={styles.errorBox}>
                  <MonoText style={styles.errorText}>{node.error}</MonoText>
                </View>
              </View>
            ) : null}

            {inputs.length > 0 ? (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Inputs</Text>
                {inputs.map((entry) => (
                  <View key={entry.key} style={styles.recordBlock}>
                    <Text style={styles.recordKey}>{entry.key}</Text>
                    <MonoText>{entry.text}</MonoText>
                  </View>
                ))}
              </View>
            ) : null}

            {outputs.length > 0 ? (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Outputs</Text>
                {outputs.map((entry) => (
                  <View key={entry.key} style={styles.recordBlock}>
                    <Text style={styles.recordKey}>{entry.key}</Text>
                    <MonoText>{entry.text}</MonoText>
                  </View>
                ))}
              </View>
            ) : null}

            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Log tail</Text>
              {historyTruncated ? (
                <Notice tone="warning">
                  Earlier events were truncated; showing the most recent events returned by Orc.
                </Notice>
              ) : null}
              <View style={styles.logBox}>
                {logText ? (
                  <MonoText>{logText}</MonoText>
                ) : (
                  <Text style={styles.emptyLog}>No log output for this node yet.</Text>
                )}
              </View>
            </View>
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: radius.lg,
      borderTopRightRadius: radius.lg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      maxHeight: '88%',
    },
    sheetHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.lg,
      paddingBottom: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    sheetTitleBlock: { flex: 1, gap: spacing.xs },
    sheetTitle: { color: colors.text, fontSize: 17, fontWeight: '600' },
    sheetMetaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
    nodeType: { color: colors.muted, fontSize: 12, fontFamily: fonts.mono },
    duration: { color: colors.faint, fontSize: 12 },
    sheetScroll: { flexGrow: 0 },
    sheetContent: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xl },
    section: { gap: spacing.sm },
    sectionLabel: {
      color: colors.muted,
      fontSize: 11,
      fontWeight: '600',
      letterSpacing: 0.3,
      textTransform: 'uppercase',
    },
    recordBlock: {
      backgroundColor: colors.fill,
      borderRadius: radius.sm,
      padding: spacing.md,
      gap: spacing.xs,
    },
    recordKey: { color: colors.muted, fontSize: 12, fontWeight: '600' },
    errorBox: {
      backgroundColor: tint(colors.destructive, 0.08),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tint(colors.destructive, 0.4),
      borderRadius: radius.sm,
      padding: spacing.md,
    },
    errorText: { color: colors.destructive },
    logBox: {
      backgroundColor: colors.fill,
      borderRadius: radius.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      padding: spacing.md,
      minHeight: 60,
    },
    emptyLog: { color: colors.faint, fontSize: 12 },
  });
}

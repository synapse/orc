import { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Check, FileText, Play, X } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { AskDefinition, WorkflowResponse } from '../contract';
import { isUnauthorizedError, userMessageForError } from '../lib/api';
import {
  askHint,
  buildStartRunRequest,
  initialRunAnswers,
  isFileAsk,
  selectedMultiChoice,
  setRunAnswer,
  toggleMultiChoice,
  type RunAnswerValues,
} from '../lib/run-start';
import { useAndroidKeyboardInset } from '../hooks/useKeyboardInset';
import { useSession } from '../session';
import { radius, spacing, tint, type ThemeColors } from '../theme';
import { useTheme } from '../theme-context';
import { Button, ErrorNotice, Notice } from './ui';

export interface RunSheetProps {
  visible: boolean;
  workflowId: string | null;
  workflowName: string;
  projectName: string;
  onClose: () => void;
  onStarted: (runId: string, projectName: string) => void;
}

export function RunSheet({ visible, workflowId, workflowName, projectName, onClose, onStarted }: RunSheetProps) {
  const { api, requireReauth } = useSession();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [response, setResponse] = useState<WorkflowResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<RunAnswerValues>({});
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const keyboardInset = useAndroidKeyboardInset(visible && workflowId !== null);

  useEffect(() => {
    if (!workflowId || !api) {
      setResponse(null);
      setLoading(false);
      setLoadError(null);
      return;
    }
    let cancelled = false;
    setResponse(null);
    setAnswers({});
    setLoadError(null);
    setStartError(null);
    setStarting(false);
    setLoading(true);
    (async () => {
      try {
        const result = await api.workflow(workflowId);
        if (cancelled) return;
        setResponse(result);
        setAnswers(initialRunAnswers(result.asks));
      } catch (caught) {
        if (cancelled) return;
        if (isUnauthorizedError(caught)) requireReauth();
        setLoadError(userMessageForError(caught));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [api, workflowId, requireReauth, reloadKey]);

  const start = async () => {
    if (!api || !workflowId || !response) return;
    setStarting(true);
    setStartError(null);
    try {
      const result = await api.startRun(workflowId, buildStartRunRequest(response.asks, answers));
      onStarted(result.runId, projectName);
    } catch (caught) {
      if (isUnauthorizedError(caught)) requireReauth();
      setStartError(userMessageForError(caught));
    } finally {
      setStarting(false);
    }
  };

  const asks = response?.asks ?? [];

  return (
    <Modal visible={visible && workflowId !== null} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={[styles.overlay, keyboardInset > 0 ? { paddingBottom: keyboardInset } : null]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close run form" />
        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.title} numberOfLines={2}>{workflowName || 'Start run'}</Text>
              <Text style={styles.subtitle}>{projectName}</Text>
            </View>
            <Button
              label="Close"
              onPress={onClose}
              variant="ghost"
              small
              icon={<X size={14} color={colors.muted} />}
            />
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {loading ? (
              <Text style={styles.muted}>Loading workflow inputs…</Text>
            ) : loadError ? (
              <ErrorNotice message={loadError} onRetry={() => setReloadKey((key) => key + 1)} />
            ) : response ? (
              <>
                {response.workflow.description ? (
                  <Text style={styles.description}>{response.workflow.description}</Text>
                ) : null}
                {asks.length === 0 ? (
                  <Text style={styles.muted}>This workflow has no run inputs. Start it now.</Text>
                ) : (
                  asks.map((ask) => (
                    <AskControl
                      key={ask.key}
                      ask={ask}
                      answers={answers}
                      onChange={setAnswers}
                      disabled={starting}
                    />
                  ))
                )}
                {startError ? <Notice tone="danger" title="Could not start the run">{startError}</Notice> : null}
              </>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <Button label="Cancel" onPress={onClose} variant="secondary" style={styles.footerButton} disabled={starting} />
            <Button
              label="Start run"
              onPress={() => { void start(); }}
              style={styles.footerButton}
              disabled={!response || loading || !!loadError || starting}
              busy={starting}
              testID="start-run-button"
              icon={<Play size={14} color={colors.onPrimary} />}
            />
          </View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function AskControl({
  ask,
  answers,
  onChange,
  disabled,
}: {
  ask: AskDefinition;
  answers: RunAnswerValues;
  onChange: (answers: RunAnswerValues) => void;
  disabled: boolean;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const value = answers[ask.key] ?? '';
  const hint = askHint(ask);

  if (isFileAsk(ask)) {
    return (
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>{ask.title}</Text>
        <View style={styles.fileHintBox}>
          <View style={styles.fileHintRow}>
            <FileText size={13} color={colors.warning} />
            <Text style={styles.fileHintLabel}>Set on desktop</Text>
          </View>
          <Text style={styles.fieldHint}>{hint}</Text>
        </View>
      </View>
    );
  }

  if (ask.kind === 'singleChoice' || ask.kind === 'multiChoice') {
    const options = ask.options ?? [];
    const selected = ask.kind === 'multiChoice' ? selectedMultiChoice(ask, answers) : value ? [value] : [];
    const toggle = (optionValue: string) => {
      if (ask.kind === 'multiChoice') {
        onChange(toggleMultiChoice(ask, answers, optionValue));
      } else {
        onChange(setRunAnswer(answers, ask.key, value === optionValue ? '' : optionValue));
      }
    };
    return (
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>{ask.title}</Text>
        {hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
        <View style={styles.chipWrap} accessibilityRole="radiogroup">
          {options.map((option) => {
            const isSelected = selected.includes(option.value);
            return (
              <Pressable
                key={option.value}
                onPress={() => toggle(option.value)}
                disabled={disabled}
                testID={`run-ask-${ask.key}-${option.value}`}
                accessibilityRole={ask.kind === 'multiChoice' ? 'checkbox' : 'radio'}
                accessibilityState={{ checked: isSelected, disabled }}
                style={({ pressed }) => [
                  styles.choiceChip,
                  isSelected && styles.choiceChipSelected,
                  pressed && !disabled && styles.chipPressed,
                  disabled && styles.chipDisabled,
                ]}
              >
                {isSelected ? <Check size={13} color={colors.text} /> : null}
                <Text style={[styles.choiceLabel, isSelected && styles.choiceLabelSelected]}>{option.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{ask.title}</Text>
      <TextInput
        value={value}
        onChangeText={(text) => onChange(setRunAnswer(answers, ask.key, text))}
        editable={!disabled}
        placeholder="Type an answer"
        placeholderTextColor={colors.faint}
        style={[styles.input, styles.multiline]}
        multiline
        textAlignVertical="top"
        testID={`run-ask-${ask.key}`}
      />
    </View>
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
      maxHeight: '90%',
    },
    header: {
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
    headerText: { flex: 1, gap: 2 },
    title: { color: colors.text, fontSize: 17, fontWeight: '600' },
    subtitle: { color: colors.muted, fontSize: 13 },
    scroll: { flexGrow: 0 },
    content: { padding: spacing.lg, gap: spacing.lg },
    description: { color: colors.muted, fontSize: 14, lineHeight: 20 },
    muted: { color: colors.muted, fontSize: 13 },
    field: { gap: spacing.sm },
    fieldLabel: { color: colors.text, fontSize: 14, fontWeight: '500' },
    fieldHint: { color: colors.faint, fontSize: 12, lineHeight: 17 },
    fileHintBox: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderStyle: 'dashed',
      borderRadius: radius.sm,
      padding: spacing.md,
      backgroundColor: colors.fill,
      gap: 2,
    },
    fileHintRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    fileHintLabel: { color: colors.warning, fontSize: 12, fontWeight: '700' },
    input: {
      backgroundColor: 'transparent',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: radius.sm,
      color: colors.text,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      fontSize: 14,
    },
    multiline: { minHeight: 76 },
    chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    choiceChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: radius.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    choiceChipSelected: { borderColor: colors.ring, backgroundColor: tint(colors.ring, 0.12) },
    chipPressed: { opacity: 0.8 },
    chipDisabled: { opacity: 0.5 },
    choiceLabel: { color: colors.text, fontSize: 14 },
    choiceLabelSelected: { fontWeight: '600' },
    footer: {
      flexDirection: 'row',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    footerButton: { flex: 1 },
  });
}

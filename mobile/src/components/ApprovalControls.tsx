import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ApprovalField, ApprovalWaitingForm } from '../contract';
import { isUnauthorizedError, userMessageForError } from '../lib/api';
import {
  approvalFieldProblems,
  approvalFileHint,
  blockingFileFields,
  buildApprovalDecision,
  canApproveApproval,
  initialApprovalAnswers,
  isApprovalFieldVisible,
  setApprovalAnswer,
  type ApprovalAnswer,
  type ApprovalAnswers,
} from '../lib/approval-form';
import { useSession } from '../session';
import { colors, radius, spacing } from '../theme';
import { Button, Notice } from './ui';

export interface ApprovalControlsProps {
  runId: string;
  nodeId: string;
  form: ApprovalWaitingForm | undefined;
  onSubmitted: () => void;
}

export function ApprovalControls({ runId, nodeId, form, onSubmitted }: ApprovalControlsProps) {
  const { api, requireReauth } = useSession();
  const [answers, setAnswers] = useState<ApprovalAnswers>(() => (form ? initialApprovalAnswers(form) : {}));
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resetKeyRef = useRef<string | null>(null);

  const formShape = useMemo(() => (form
    ? JSON.stringify({
      title: form.title,
      fields: form.fields.map((field) => ({
        key: field.key,
        label: field.label,
        type: field.type,
        options: field.options,
        min: field.min,
        max: field.max,
        step: field.step,
        required: field.required,
        showWhen: field.showWhen,
        description: field.description,
      })),
      values: form.values,
    })
    : ''), [form]);

  useEffect(() => {
    const key = `${runId}/${nodeId}/${formShape}`;
    if (resetKeyRef.current === key) return;
    resetKeyRef.current = key;
    setAnswers(form ? initialApprovalAnswers(form) : {});
    setError(null);
  }, [runId, nodeId, formShape, form]);

  const problems = useMemo(() => (form ? approvalFieldProblems(form, answers) : []), [form, answers]);
  const blockingFiles = useMemo(() => (form ? blockingFileFields(form, answers) : []), [form, answers]);
  const blockingKeys = useMemo(() => new Set(blockingFiles.map((field) => field.key)), [blockingFiles]);
  const canApprove = form ? canApproveApproval(form, answers) : true;

  const submit = async (approved: boolean) => {
    if (!api) return;
    setSubmitting(approved ? 'approve' : 'deny');
    setError(null);
    try {
      await api.approve(runId, nodeId, buildApprovalDecision(approved, form, answers));
      onSubmitted();
    } catch (caught) {
      if (isUnauthorizedError(caught)) requireReauth();
      setError(userMessageForError(caught));
    } finally {
      setSubmitting(null);
    }
  };

  const update = (key: string, value: ApprovalAnswer) => {
    setAnswers((current) => setApprovalAnswer(current, key, value));
  };

  const visibleFields = form ? form.fields.filter((field) => isApprovalFieldVisible(field, answers)) : [];

  return (
    <View style={styles.container}>
      {form?.title ? <Text style={styles.formTitle}>{form.title}</Text> : null}
      {visibleFields.map((field) => {
        if (field.type === 'note') {
          return (
            <View key={field.key} style={styles.noteBox}>
              {field.label ? <Text style={styles.noteLabel}>{field.label}</Text> : null}
              <Text style={styles.noteText}>{field.description || 'No answer needed.'}</Text>
            </View>
          );
        }
        const fieldProblems = problems.filter((problem) => problem.key === field.key && !blockingKeys.has(field.key));
        return (
          <View key={field.key} style={styles.field}>
            <Text style={styles.fieldLabel}>
              {field.label || field.key}
              {field.required ? <Text style={styles.required}> *</Text> : null}
            </Text>
            {field.description ? <Text style={styles.fieldDescription}>{field.description}</Text> : null}
            <ApprovalFieldControl field={field} answers={answers} update={update} disabled={submitting !== null} />
            {fieldProblems.map((problem) => (
              <Text key={problem.message} style={styles.problemText}>{problem.message}</Text>
            ))}
          </View>
        );
      })}

      {blockingFiles.length > 0 ? (
        <Notice tone="warning">
          Required file fields can only be set on the desktop, so this approval cannot be approved from the phone.
          You can still deny it.
        </Notice>
      ) : form && !canApprove ? (
        <Text style={styles.hintText}>Complete the required fields to approve. You can still deny.</Text>
      ) : form ? (
        <Text style={styles.hintText}>Review the form and choose Approve or Deny. Responses are read-only from the phone.</Text>
      ) : (
        <Text style={styles.hintText}>No form fields. Choose Approve or Deny; responses are read-only from the phone.</Text>
      )}

      {error ? <Notice tone="danger" title="Could not submit decision">{error}</Notice> : null}

      <View style={styles.actions}>
        <Button
          label="Deny"
          onPress={() => { void submit(false); }}
          variant="secondary"
          style={styles.actionButton}
          disabled={submitting !== null}
          busy={submitting === 'deny'}
          testID="deny-button"
        />
        <Button
          label="Approve"
          onPress={() => { void submit(true); }}
          style={styles.actionButton}
          disabled={submitting !== null || !canApprove}
          busy={submitting === 'approve'}
          testID="approve-button"
        />
      </View>
    </View>
  );
}

function ApprovalFieldControl({
  field,
  answers,
  update,
  disabled,
}: {
  field: ApprovalField;
  answers: ApprovalAnswers;
  update: (key: string, value: ApprovalAnswer) => void;
  disabled: boolean;
}) {
  const value = answers[field.key];
  const raw = value === undefined || value === null ? '' : Array.isArray(value) ? value.join(', ') : String(value);

  switch (field.type) {
    case 'boolean': {
      const checked = value === true || value === 'true';
      return (
        <Pressable
          onPress={() => update(field.key, !checked)}
          disabled={disabled}
          testID={`approval-field-${field.key}`}
          accessibilityRole="checkbox"
          accessibilityState={{ checked, disabled }}
          accessibilityLabel={field.label || field.key}
          style={({ pressed }) => [styles.checkboxRow, pressed && !disabled && { opacity: 0.75 }, disabled && { opacity: 0.5 }]}
        >
          <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
            {checked ? <Text style={styles.checkboxMark}>✓</Text> : null}
          </View>
          <Text style={styles.checkboxLabel}>{checked ? 'Yes' : 'No'}</Text>
        </Pressable>
      );
    }

    case 'enum': {
      const selected = raw;
      return (
        <View style={styles.chipWrap} accessibilityRole="radiogroup">
          {(field.options ?? []).map((option) => {
            const isSelected = selected === option;
            return (
              <Pressable
                key={option}
                onPress={() => update(field.key, isSelected ? '' : option)}
                disabled={disabled}
                testID={`approval-choice-${field.key}-${option}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected, disabled }}
                style={[styles.choiceChip, isSelected && styles.choiceChipSelected, disabled && { opacity: 0.5 }]}
              >
                <Text style={[styles.choiceLabel, isSelected && styles.choiceLabelSelected]}>{option}</Text>
              </Pressable>
            );
          })}
        </View>
      );
    }

    case 'multiselect': {
      const selected = Array.isArray(value) ? value : [];
      return (
        <View style={styles.chipWrap} accessibilityRole="group">
          {(field.options ?? []).map((option) => {
            const isSelected = selected.includes(option);
            return (
              <Pressable
                key={option}
                onPress={() => update(
                  field.key,
                  isSelected ? selected.filter((item) => item !== option) : [...selected, option],
                )}
                disabled={disabled}
                testID={`approval-choice-${field.key}-${option}`}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isSelected, disabled }}
                style={[styles.choiceChip, isSelected && styles.choiceChipSelected, disabled && { opacity: 0.5 }]}
              >
                <Text style={[styles.choiceLabel, isSelected && styles.choiceLabelSelected]}>{option}</Text>
              </Pressable>
            );
          })}
        </View>
      );
    }

    case 'file':
      return (
        <View style={styles.fileBox}>
          <Text style={[styles.fileText, field.required && !raw.trim() && styles.fileTextRequired]}>
            {approvalFileHint(field, value)}
          </Text>
        </View>
      );

    case 'slider': {
      const min = field.min ?? 0;
      const max = field.max ?? 100;
      const step = field.step && field.step > 0 ? field.step : 1;
      const numeric = Number(raw);
      const current = raw.trim() && Number.isFinite(numeric) ? numeric : min;
      const percent = max > min ? Math.max(0, Math.min(100, ((current - min) / (max - min)) * 100)) : 0;
      const clamp = (next: number) => Math.max(min, Math.min(max, next));
      return (
        <View style={styles.sliderBlock}>
          <View style={styles.sliderRow}>
            <Pressable
              onPress={() => update(field.key, clamp(current - step))}
              disabled={disabled || current <= min}
              accessibilityRole="button"
              accessibilityLabel={`Decrease ${field.label || field.key}`}
              style={[styles.stepButton, (disabled || current <= min) && { opacity: 0.4 }]}
            >
              <Text style={styles.stepButtonLabel}>−</Text>
            </Pressable>
            <TextInput
              value={raw}
              onChangeText={(text) => update(field.key, text)}
              editable={!disabled}
              keyboardType="decimal-pad"
              placeholder={String(min)}
              placeholderTextColor={colors.faint}
              style={[styles.input, styles.numberInput]}
              accessibilityLabel={field.label || field.key}
              testID={`approval-field-${field.key}`}
            />
            <Pressable
              onPress={() => update(field.key, clamp(current + step))}
              disabled={disabled || current >= max}
              accessibilityRole="button"
              accessibilityLabel={`Increase ${field.label || field.key}`}
              style={[styles.stepButton, (disabled || current >= max) && { opacity: 0.4 }]}
            >
              <Text style={styles.stepButtonLabel}>+</Text>
            </Pressable>
          </View>
          <View style={styles.sliderTrack}>
            <View style={[styles.sliderFill, { width: `${percent}%` }]} />
          </View>
          <Text style={styles.rangeText}>Range {min}–{max}, step {step}</Text>
        </View>
      );
    }

    case 'date':
      return (
        <TextInput
          value={raw}
          onChangeText={(text) => update(field.key, text)}
          editable={!disabled}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={colors.faint}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          accessibilityLabel={field.label || field.key}
          testID={`approval-field-${field.key}`}
        />
      );

    case 'number':
      return (
        <TextInput
          value={raw}
          onChangeText={(text) => update(field.key, text)}
          editable={!disabled}
          keyboardType="decimal-pad"
          placeholder={field.min !== undefined || field.max !== undefined ? `${field.min ?? ''}–${field.max ?? ''}` : '0'}
          placeholderTextColor={colors.faint}
          style={styles.input}
          accessibilityLabel={field.label || field.key}
          testID={`approval-field-${field.key}`}
        />
      );

    default:
      return (
        <TextInput
          value={raw}
          onChangeText={(text) => update(field.key, text)}
          editable={!disabled}
          placeholder="Type an answer"
          placeholderTextColor={colors.faint}
          style={[styles.input, styles.multiline]}
          multiline
          textAlignVertical="top"
          accessibilityLabel={field.label || field.key}
          testID={`approval-field-${field.key}`}
        />
      );
  }
}

const styles = StyleSheet.create({
  container: { gap: spacing.md },
  formTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  field: { gap: spacing.xs },
  fieldLabel: { color: colors.text, fontSize: 14, fontWeight: '600' },
  required: { color: colors.danger },
  fieldDescription: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  noteBox: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.sm,
    padding: spacing.md,
    gap: 2,
  },
  noteLabel: { color: colors.text, fontSize: 12, fontWeight: '700' },
  noteText: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  input: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.sm,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 15,
  },
  multiline: { minHeight: 76 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  choiceChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  choiceChipSelected: { borderColor: colors.accent, backgroundColor: 'rgba(110, 168, 254, 0.16)' },
  choiceLabel: { color: colors.text, fontSize: 14 },
  choiceLabelSelected: { color: colors.accent, fontWeight: '600' },
  checkboxRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, alignSelf: 'flex-start' },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
  },
  checkboxChecked: { backgroundColor: colors.accent, borderColor: colors.accent },
  checkboxMark: { color: colors.accentText, fontSize: 14, fontWeight: '800', lineHeight: 16 },
  checkboxLabel: { color: colors.text, fontSize: 14 },
  fileBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderStyle: 'dashed',
    borderRadius: radius.sm,
    padding: spacing.md,
    backgroundColor: colors.surfaceRaised,
  },
  fileText: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  fileTextRequired: { color: colors.warning, fontWeight: '600' },
  sliderBlock: { gap: spacing.sm },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  numberInput: { flex: 1, textAlign: 'center' },
  stepButton: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepButtonLabel: { color: colors.text, fontSize: 20, lineHeight: 22, fontWeight: '600' },
  sliderTrack: { height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: 'hidden' },
  sliderFill: { height: 4, backgroundColor: colors.accent },
  rangeText: { color: colors.faint, fontSize: 11 },
  problemText: { color: colors.danger, fontSize: 12 },
  hintText: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  actionButton: { flex: 1 },
});

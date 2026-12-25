import type { ApprovalDecisionRequest, ApprovalField, ApprovalWaitingForm, FormAnswerValue } from '../contract';

export type ApprovalAnswer = FormAnswerValue;
export type ApprovalAnswers = Record<string, ApprovalAnswer>;

export interface ApprovalFieldProblem {
  key: string;
  message: string;
}

function splitList(raw: string): string[] {
  return raw.split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
}

/** Convert a server-prefilled string into the typed value its field expects (mirrors desktop ApprovalDialog). */
export function coerceApprovalPrefill(field: ApprovalField, raw: string): ApprovalAnswer {
  if (field.type === 'note') return '';
  if (field.type === 'multiselect') return splitList(raw);
  if (field.type === 'boolean') return raw === 'true';
  if (field.type === 'slider') return raw.trim() && Number.isFinite(Number(raw)) ? Number(raw) : field.min ?? 0;
  if (field.type === 'number' && raw.trim() && Number.isFinite(Number(raw))) return Number(raw);
  return raw;
}

/** Prefilled form values converted to typed controls; all non-note fields exist so hidden values survive toggles. */
export function initialApprovalAnswers(form: ApprovalWaitingForm): ApprovalAnswers {
  const out: ApprovalAnswers = {};
  for (const field of form.fields) {
    if (field.type === 'note') continue;
    out[field.key] = coerceApprovalPrefill(field, form.values[field.key] ?? '');
  }
  return out;
}

export function setApprovalAnswer(answers: ApprovalAnswers, key: string, value: ApprovalAnswer): ApprovalAnswers {
  return { ...answers, [key]: value };
}

export function toggleMultiSelect(answers: ApprovalAnswers, key: string, option: string): ApprovalAnswers {
  const current = answers[key];
  const list = Array.isArray(current) ? current : [];
  const next = list.includes(option) ? list.filter((item) => item !== option) : [...list, option];
  return { ...answers, [key]: next };
}

/** Same showWhen semantics as the engine: equal string forms, or membership for a multiselect. */
export function isApprovalFieldVisible(field: ApprovalField, answers: Record<string, unknown>): boolean {
  if (!field.showWhen) return true;
  const value = answers[field.showWhen.key];
  if (Array.isArray(value)) return value.includes(String(field.showWhen.equals));
  return String(value ?? '') === String(field.showWhen.equals);
}

export function visibleApprovalFields(form: ApprovalWaitingForm, answers: ApprovalAnswers): ApprovalField[] {
  return form.fields.filter((field) => field.type !== 'note' && isApprovalFieldVisible(field, answers));
}

function isEmptyAnswer(value: unknown): boolean {
  return value === undefined || value === null
    || (typeof value === 'string' && !value.trim())
    || (Array.isArray(value) && value.length === 0);
}

/**
 * Client-side mirror of the engine's `validateFormAnswers`, keyed by field so the UI can show
 * inline messages. The server re-validates on Approve and returns 422 without consuming the approval.
 */
export function approvalFieldProblems(form: ApprovalWaitingForm, answers: ApprovalAnswers): ApprovalFieldProblem[] {
  const problems: ApprovalFieldProblem[] = [];
  for (const field of form.fields) {
    if (field.type === 'note' || !isApprovalFieldVisible(field, answers)) continue;
    const label = field.label || field.key;
    const value = answers[field.key];
    const add = (message: string) => problems.push({ key: field.key, message });
    if (isEmptyAnswer(value)) {
      if (field.required) add(`${label} is required`);
      continue;
    }
    if (field.type === 'number' || field.type === 'slider') {
      const number = Number(value);
      if (!Number.isFinite(number)) add(`${label} must be a number`);
      else if (field.min !== undefined && number < field.min) add(`${label} must be at least ${field.min}`);
      else if (field.max !== undefined && number > field.max) add(`${label} must be at most ${field.max}`);
    }
    if (field.type === 'boolean' && typeof value !== 'boolean' && value !== 'true' && value !== 'false') {
      add(`${label} must be true or false`);
    }
    if (field.type === 'enum' && !field.options?.includes(String(value))) {
      add(`${label} must be one of ${field.options?.join(', ')}`);
    }
    if (field.type === 'multiselect') {
      if (!Array.isArray(value)) add(`${label} must be a list`);
      else if (value.some((item) => !field.options?.includes(String(item)))) {
        add(`${label} must only use ${field.options?.join(', ')}`);
      }
    }
    if (field.type === 'date') {
      const text = String(value);
      const date = new Date(`${text}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
        add(`${label} must be a date`);
      }
    }
  }
  return problems;
}

export function approvalValidationProblems(form: ApprovalWaitingForm, answers: ApprovalAnswers): string[] {
  return approvalFieldProblems(form, answers).map((problem) => problem.message);
}

/** Visible required file fields with no prefilled value: the phone cannot attach files, so Approve is blocked. */
export function blockingFileFields(form: ApprovalWaitingForm, answers: ApprovalAnswers): ApprovalField[] {
  return form.fields.filter((field) =>
    field.type === 'file'
    && field.required
    && isApprovalFieldVisible(field, answers)
    && isEmptyAnswer(answers[field.key]));
}

export function canApproveApproval(form: ApprovalWaitingForm | undefined, answers: ApprovalAnswers): boolean {
  if (!form) return true;
  return blockingFileFields(form, answers).length === 0 && approvalFieldProblems(form, answers).length === 0;
}

/** The JSON body for `POST /v1/runs/:id/approvals/:nodeId`: approve sends visible typed answers, deny sends no form. */
export function buildApprovalDecision(
  approved: boolean,
  form: ApprovalWaitingForm | undefined,
  answers: ApprovalAnswers,
): ApprovalDecisionRequest {
  if (!approved || !form) return { approved };
  const payload: Record<string, ApprovalAnswer> = {};
  for (const field of visibleApprovalFields(form, answers)) {
    const value = answers[field.key];
    if (value !== undefined) payload[field.key] = value;
  }
  return { approved: true, form: payload };
}

export function approvalFileHint(field: ApprovalField, value: ApprovalAnswer | undefined): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text) return `Set on desktop: ${text}`;
  return field.required
    ? 'Required — set this file on the desktop to approve.'
    : 'Optional — files can only be set on the desktop.';
}

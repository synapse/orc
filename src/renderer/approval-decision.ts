/** Trimmed reject reason, or null when the reason is empty. Reject sends the non-empty trimmed reason back as feedback. */
export function rejectNote(reason: string): string | null {
  const trimmed = reason.trim();
  return trimmed || null;
}

/** The edited response on approve, or undefined when the user never changed it. */
export function approveText(text: string, defaultText: string): string | undefined {
  return text === defaultText ? undefined : text;
}

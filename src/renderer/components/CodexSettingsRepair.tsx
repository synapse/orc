import { useState } from 'react';
import { CODEX_SANDBOXES, repairCodexSettings, type CodexSandbox } from '../../core/adapters.ts';
import { AppSelect, Field } from '../form.tsx';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

/** Shared repair for node overrides and provider defaults. Changes apply only on button click. */
export function CodexSettingsRepair({ args, permissionMode, onRepair }: {
  args: string[]; permissionMode?: string;
  onRepair: (settings: { args: string[]; permissionMode: CodexSandbox }) => void;
}) {
  const validMode = CODEX_SANDBOXES.find((mode) => mode === permissionMode);
  const [sandbox, setSandbox] = useState<CodexSandbox>(validMode ?? (permissionMode === 'acceptEdits' ? 'workspace-write' : 'read-only'));
  const repaired = repairCodexSettings({ args, permissionMode }, sandbox);
  const hasToolLists = repaired.args.length !== args.length;
  if (!hasToolLists && (!permissionMode || validMode)) return null;
  return <Alert className="notice info codex-repair">
    <AlertDescription>
      <p>Replace Claude settings with Codex settings.{hasToolLists && ' Removes Claude tool-list flags and their values; Codex uses a sandbox instead.'}</p>
      <Field label="Replacement sandbox">
        <AppSelect ariaLabel="Replacement sandbox" value={sandbox} onValueChange={(value) => setSandbox(value as CodexSandbox)}
          options={CODEX_SANDBOXES.map((mode) => ({ value: mode, label: mode }))} />
      </Field>
      <Button variant="outline" size="sm" type="button" onClick={() => onRepair({ args: repaired.args, permissionMode: sandbox })}>Repair for Codex</Button>
    </AlertDescription>
  </Alert>;
}

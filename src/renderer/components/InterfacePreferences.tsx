import { useState } from 'react';
import { setInterfacePreferences, useInterfacePreferences } from '../interface-preferences.ts';
import type { InterfacePreferences as InterfacePreferencesState } from '../../core/preferences.ts';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';

const EDGE_TYPE_OPTIONS: { value: InterfacePreferencesState['edgeType']; label: string }[] = [
  { value: 'default', label: 'Default' },
  { value: 'straight', label: 'Straight' },
  { value: 'step', label: 'Step' },
  { value: 'smoothstep', label: 'Smoothstep' },
];

interface ToggleDefinition {
  testId: string;
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function InterfacePreferences() {
  const prefs = useInterfacePreferences();
  const [error, setError] = useState('');

  const update = (patch: Partial<InterfacePreferencesState>) => {
    setError('');
    void setInterfacePreferences(patch).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not save interface preferences'));
  };

  const toggles: ToggleDefinition[] = [
    {
      testId: 'interface-animate-run-edges',
      title: 'Animate run edges',
      description: 'Highlight the line into a running node from a node that already ran.',
      checked: prefs.animateRunEdges,
      onChange: (checked) => update({ animateRunEdges: checked }),
    },
    {
      testId: 'interface-show-background',
      title: 'Show background',
      description: 'Show the dotted canvas background.',
      checked: prefs.showBackground,
      onChange: (checked) => update({ showBackground: checked }),
    },
    {
      testId: 'interface-show-minimap',
      title: 'Show minimap',
      description: 'Show the overview map in the canvas corner.',
      checked: prefs.showMinimap,
      onChange: (checked) => update({ showMinimap: checked }),
    },
    {
      testId: 'interface-show-controls',
      title: 'Show controls',
      description: 'Show the zoom and fit controls.',
      checked: prefs.showControls,
      onChange: (checked) => update({ showControls: checked }),
    },
    {
      testId: 'interface-focus-running-node',
      title: 'Follow running node',
      description: 'Pan and zoom to a node when it starts running. Fires once per turn, including each loop round.',
      checked: prefs.focusRunningNode,
      onChange: (checked) => update({ focusRunningNode: checked }),
    },
    {
      testId: 'interface-prevent-node-collision',
      title: 'Prevent node collisions',
      description: 'Shift newly added nodes clear of existing nodes when they would overlap.',
      checked: prefs.preventNodeCollision,
      onChange: (checked) => update({ preventNodeCollision: checked }),
    },
  ];

  const handleEdgeTypeChange = (value: string | null) => {
    if (value) update({ edgeType: value as InterfacePreferencesState['edgeType'] });
  };

  return (
    <ScrollArea className="interface-preferences min-h-0 flex-1">
      <div className="mx-auto w-full max-w-150 space-y-5 p-5">
        <div data-testid="field">
          <label>Edge type</label>
          <Select
            value={prefs.edgeType}
            onValueChange={handleEdgeTypeChange}
          >
            <SelectTrigger
              data-testid="interface-edge-type"
              className="mt-1 w-48"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EDGE_TYPE_OPTIONS.map((option) => (
                <SelectItem
                  key={option.value}
                  value={option.value}
                >
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-1 text-xs text-muted-foreground">
            The shape of connections on every canvas; loop edges keep their overhead lane. Changes apply immediately.
          </p>
        </div>

        {toggles.map((toggle) => (
          <label
            key={toggle.testId}
            className="flex items-start gap-2 text-xs"
          >
            <Checkbox
              className="mt-0.5"
              checked={toggle.checked}
              onCheckedChange={(value) => toggle.onChange(value === true)}
              data-testid={toggle.testId}
              aria-label={toggle.title}
            />
            <span>
              <strong className="font-medium text-foreground">{toggle.title}</strong>
              <span className="block text-muted-foreground">{toggle.description}</span>
            </span>
          </label>
        ))}

        {error && (
          <p
            role="alert"
            className="text-xs text-destructive"
          >
            {error}
          </p>
        )}
      </div>
    </ScrollArea>
  );
}

import { useState } from 'react';
import {
  DARK_THEMES,
  LIGHT_THEMES,
  type DarkThemeName,
  type LightThemeName,
  type ThemeMode,
  type ThemePreference,
} from '../../core/theme.ts';
import { getThemePreference, setThemePreference } from '../theme.ts';
import { Icon } from './Icon.tsx';
import { ThemePreview } from './ThemePreview.tsx';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

const MODE_OPTIONS: { value: ThemeMode; label: string; icon: string; tooltip: string }[] = [
  { value: 'light', label: 'Light', icon: 'sun', tooltip: 'Use the light theme' },
  { value: 'dark', label: 'Dark', icon: 'moon', tooltip: 'Use the dark theme' },
  { value: 'auto', label: 'Auto', icon: 'monitor', tooltip: 'Follow your system appearance' },
];

const cardClass = (selected: boolean) =>
  cn(
    'h-full gap-0 overflow-hidden border p-0 transition-colors',
    selected ? 'border-ring ring-2 ring-ring/30' : 'border-border hover:bg-accent/40'
  );

function ThemeGrid({ mode, options, value, onChange }: {
  mode: 'light' | 'dark';
  options: readonly { id: string; label: string; hint: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return <RadioGroup
    value={value}
    onValueChange={onChange}
    className="grid grid-cols-5 gap-3 max-[700px]:grid-cols-2 max-[480px]:grid-cols-1"
    aria-label={`${mode === 'light' ? 'Light' : 'Dark'} theme`}
  >
    {options.map((option) => {
      const selected = value === option.id;
      const id = `${mode}-theme-${option.id}`;
      return <Label key={option.id} htmlFor={id} className="cursor-pointer">
        <Card className={cardClass(selected)}>
          <ThemePreview theme={option.id} mode={mode} testId={`preview-${mode}-${option.id}`} />
          <div className="flex items-center gap-2 border-t border-border px-3 py-2">
            <div className="min-w-0">
              <span className="block text-xs font-medium">{option.label}</span>
              <span className="block truncate text-[10px] text-muted-foreground">{option.hint}</span>
            </div>
            <RadioGroupItem
              id={id}
              data-testid={id}
              value={option.id}
              className="ml-auto"
            />
          </div>
        </Card>
      </Label>;
    })}
  </RadioGroup>;
}

export function AppearancePreferences() {
  const [preference, setPreference] = useState<ThemePreference>(getThemePreference);

  const update = (patch: Partial<ThemePreference>) => {
    const next = { ...preference, ...patch };
    setPreference(next);
    setThemePreference(next);
  };

  return <ScrollArea className="appearance-preferences min-h-0 flex-1">
    <div className="mx-auto w-full max-w-4xl p-5">
      <div className="flex items-start justify-between gap-6 max-[600px]:flex-col">
        <div>
          <h2 className="text-sm font-semibold">Appearance</h2>
          <p className="mt-1 text-xs text-muted-foreground">Pick a theme for light mode and one for dark mode. Auto uses your system appearance to switch between them.</p>
        </div>
        <ToggleGroup
          type="single"
          value={preference.mode}
          onValueChange={(value) => { if (value) update({ mode: value as ThemeMode }); }}
          variant="outline"
          size="sm"
          spacing={0}
          className="shrink-0 rounded-md border border-border bg-secondary/60 p-0.5 max-[600px]:mt-3"
          aria-label="Appearance mode"
        >
          {MODE_OPTIONS.map((option) => (
            <Tooltip key={option.value}>
              <TooltipTrigger asChild>
                <ToggleGroupItem
                  value={option.value}
                  aria-label={option.label}
                  data-testid={`mode-${option.value}`}
                  className="gap-1.5 px-2.5 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-xs"
                >
                  <Icon name={option.icon} size={14} />
                  {option.value === 'auto' && <span>Auto</span>}
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>{option.tooltip}</TooltipContent>
            </Tooltip>
          ))}
        </ToggleGroup>
      </div>

      <div className="mt-6 flex items-baseline justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Light theme</h3>
          <p className="text-[11px] text-muted-foreground">Used in Light mode and when Auto sees a light system.</p>
        </div>
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{LIGHT_THEMES.length} themes</span>
      </div>
      <div className="mt-2">
        <ThemeGrid
          mode="light"
          options={LIGHT_THEMES}
          value={preference.light}
          onChange={(value) => update({ light: value as LightThemeName })}
        />
      </div>

      <div className="mt-6 flex items-baseline justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Dark theme</h3>
          <p className="text-[11px] text-muted-foreground">Used in Dark mode and when Auto sees a dark system.</p>
        </div>
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{DARK_THEMES.length} themes</span>
      </div>
      <div className="mt-2">
        <ThemeGrid
          mode="dark"
          options={DARK_THEMES}
          value={preference.dark}
          onChange={(value) => update({ dark: value as DarkThemeName })}
        />
      </div>

      <p className="mt-5 text-[11px] text-muted-foreground">Both choices are saved even when only one mode is active, so switching to Auto keeps your picks.</p>
    </div>
  </ScrollArea>;
}

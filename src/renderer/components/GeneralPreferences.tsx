import { useState } from 'react';
import { getThemePreference, setThemePreference } from '../theme.ts';
import type { ThemeMode, ThemeName, ThemePreference } from '../../core/theme.ts';
import { Icon } from './Icon.tsx';
import { UpdatePreferences } from './Updates.tsx';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

const THEME_OPTIONS: { value: ThemeName; label: string; hint: string }[] = [
  { value: 'neutral', label: 'Neutral', hint: 'The classic gray palette' },
  { value: 'oled', label: 'OLED', hint: 'True black, warm paper in light' },
  { value: 'ocean', label: 'Ocean', hint: 'Blue-tinted surfaces' },
];

const MODE_OPTIONS: { value: ThemeMode; label: string; icon: string }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'auto', label: 'Auto', icon: 'monitor' },
];

const cardClass = (selected: boolean, padding: string) =>
  cn(
    'h-full gap-0 border transition-colors',
    padding,
    selected ? 'border-ring ring-2 ring-ring/30' : 'border-border hover:bg-accent'
  );

export function GeneralPreferences() {
  const [preference, setPreference] = useState<ThemePreference>(getThemePreference);

  const update = (patch: Partial<ThemePreference>) => {
    const next = { ...preference, ...patch };
    setPreference(next);
    setThemePreference(next);
  };

  return (
    <ScrollArea className="general-preferences min-h-0 flex-1">
      <div className="mx-auto w-full max-w-150 p-5">
        <h3 className="text-sm font-semibold">Appearance</h3>
        <p className="mt-1 text-xs text-muted-foreground">Choose how Orc looks on this device.</p>

        <p className="mt-4 mb-2 text-xs font-medium uppercase text-muted-foreground">Theme</p>
        <RadioGroup
          value={preference.theme}
          onValueChange={(value) => update({ theme: value as ThemeName })}
          className="grid w-full grid-cols-3 gap-3 max-[600px]:grid-cols-1"
          aria-label="Theme"
        >
          {THEME_OPTIONS.map((option) => (
            <Label key={option.value} htmlFor={`theme-${option.value}`} className="cursor-pointer">
              <Card className={cardClass(preference.theme === option.value, 'py-3.5')}>
                <div className="flex flex-col gap-0.5 px-3.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm">{option.label}</span>
                    <RadioGroupItem
                      id={`theme-${option.value}`}
                      data-testid={`theme-${option.value}`}
                      value={option.value}
                      className="ml-auto"
                    />
                  </div>
                  <span className="pl-1 text-[11px] text-muted-foreground">{option.hint}</span>
                </div>
              </Card>
            </Label>
          ))}
        </RadioGroup>

        <p className="mt-4 mb-2 text-xs font-medium uppercase text-muted-foreground">Variant</p>
        <RadioGroup
          value={preference.mode}
          onValueChange={(value) => update({ mode: value as ThemeMode })}
          className="grid w-full grid-cols-3 gap-3 max-[600px]:grid-cols-1"
          aria-label="Appearance mode"
        >
          {MODE_OPTIONS.map((option) => (
            <Label key={option.value} htmlFor={`mode-${option.value}`} className="cursor-pointer">
              <Card className={cardClass(preference.mode === option.value, 'py-3')}>
                <div className="flex items-center gap-2.5 px-3.5">
                  <Icon name={option.icon} size={18} className="text-muted-foreground" />
                  <span className="text-sm">{option.label}</span>
                  <RadioGroupItem
                    id={`mode-${option.value}`}
                    data-testid={`mode-${option.value}`}
                    value={option.value}
                    className="ml-auto"
                  />
                </div>
              </Card>
            </Label>
          ))}
        </RadioGroup>

        <p className="mt-4 text-xs text-muted-foreground">
          Auto follows your system’s light or dark appearance. Changes are saved automatically.
        </p>
        <UpdatePreferences />
      </div>
    </ScrollArea>
  );
}

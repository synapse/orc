import { useState } from 'react';
import { getThemePreference, setThemePreference } from '../theme.ts';
import type { ThemePreference } from '../../core/theme.ts';
import { Icon } from './Icon.tsx';
import { UpdatePreferences } from './Updates.tsx';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

const THEME_OPTIONS: { value: ThemePreference; label: string; icon: string }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'auto', label: 'Auto', icon: 'monitor' },
];

export function GeneralPreferences() {
  const [theme, setTheme] = useState<ThemePreference>(getThemePreference);
  return <ScrollArea className="general-preferences min-h-0 flex-1">
    <div className="mx-auto w-full max-w-150 p-5">
      <h3 className="text-sm font-semibold">Appearance</h3>
      <p className="mt-1 text-xs text-muted-foreground">Choose how Orc looks on this device.</p>
      <RadioGroup value={theme} onValueChange={(value) => { setTheme(value as ThemePreference); setThemePreference(value as ThemePreference); }} className="my-5 grid w-full grid-cols-3 gap-3 max-[600px]:grid-cols-1" aria-label="Theme">
        {THEME_OPTIONS.map((option) => (
          <Label key={option.value} htmlFor={`theme-${option.value}`} className="cursor-pointer">
            <Card className={cn('h-full gap-0 border py-3.5 transition-colors', theme === option.value ? 'border-ring ring-2 ring-ring/30' : 'border-border hover:bg-accent')}>
              <div className="flex items-center gap-2.5 px-3.5">
                <Icon name={option.icon} size={19} className="text-muted-foreground" />
                <span className="text-sm">{option.label}</span>
                <RadioGroupItem id={`theme-${option.value}`} data-testid={`theme-${option.value}`} value={option.value} className="ml-auto" />
              </div>
            </Card>
          </Label>
        ))}
      </RadioGroup>
      <p className="text-xs text-muted-foreground">Auto follows your system’s light or dark appearance. Changes are saved automatically.</p>
      <UpdatePreferences />
    </div>
  </ScrollArea>;
}

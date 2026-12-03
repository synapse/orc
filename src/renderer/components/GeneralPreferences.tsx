import { UpdatePreferences } from './Updates.tsx';
import { ScrollArea } from '@/components/ui/scroll-area';

export function GeneralPreferences() {
  return <ScrollArea className="general-preferences min-h-0 flex-1">
    <div className="mx-auto w-full max-w-150 p-5">
      <UpdatePreferences />
    </div>
  </ScrollArea>;
}

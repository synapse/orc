import { Icon } from './Icon.tsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-muted-foreground"><Icon name="search" size={15} /></span>
      <Input type="search" aria-label={placeholder} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} className="h-9 pr-7 pl-8 [&::-webkit-search-cancel-button]:hidden" />
      {value && (
        <Button variant="ghost" size="icon-xs" className="absolute inset-y-0 right-0.5 my-auto size-6" aria-label="Clear search" onClick={() => onChange('')}>
          <Icon name="x" size={13} />
        </Button>
      )}
    </div>
  );
}

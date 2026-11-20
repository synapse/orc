import { useState } from 'react';
import { Input } from '@/components/ui/input';

/** One editable line ⇄ argv list. Local text keeps spaces while typing. */
export function ArgumentLine({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  const [text, setText] = useState(value.join(' '));
  return (
    <Input
      className="font-mono text-xs"
      value={text}
      placeholder="--message {{prompt}}"
      spellCheck={false}
      aria-label="CLI arguments"
      onChange={(event) => {
        setText(event.target.value);
        onChange(event.target.value.split(/\s+/).filter(Boolean));
      }}
    />
  );
}

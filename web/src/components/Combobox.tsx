import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { cn } from '../lib/cn';

type Option = { value: string; label: string };

type Props = {
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  error?: boolean;
  id?: string;
  'aria-describedby'?: string;
};

export const Combobox = ({
  options,
  value,
  onChange,
  placeholder,
  disabled,
  error,
  id,
  'aria-describedby': describedBy,
}: Props) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const selected = options.find((o) => o.value === value);
  const text = open ? query : selected?.label ?? '';
  const matches = options
    .filter((o) => o.label.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 50);

  const commit = (o: Option) => {
    onChange(o.value);
    setOpen(false);
    setQuery('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && open) {
      e.preventDefault();
      const o = matches[highlight] ?? matches[0];
      if (o) commit(o);
      return;
    }
    if (!open || matches.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-describedby={describedBy}
        aria-invalid={error || undefined}
        className={cn(
          'w-full rounded border bg-surface px-3 py-2 pr-8 text-sm text-text',
          'focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1',
          'disabled:bg-neutral-bg',
          error ? 'border-danger' : 'border-border',
        )}
        placeholder={placeholder}
        disabled={disabled}
        value={text}
        onFocus={(e) => {
          setOpen(true);
          setQuery(selected?.label ?? '');
          setHighlight(0);
          e.currentTarget.select();
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setHighlight(0);
        }}
        onKeyDown={onKeyDown}
      />
      {value && !disabled && (
        <button
          type="button"
          aria-label="Clear"
          className="absolute right-2 top-2.5 text-text-muted hover:text-text"
          onMouseDown={() => {
            onChange('');
            setQuery('');
          }}
        >
          <X className="h-4 w-4" />
        </button>
      )}
      {open && !disabled && (
        <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded border border-border bg-surface shadow-md">
          {matches.length === 0 ? (
            <li className="px-3 py-2 text-sm text-text-muted">No results</li>
          ) : (
            matches.map((o, i) => (
              <li key={o.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={i === highlight}
                  className={cn(
                    'block w-full px-3 py-1.5 text-left text-sm hover:bg-neutral-bg',
                    i === highlight && 'bg-neutral-bg',
                  )}
                  onMouseDown={() => commit(o)}
                >
                  {o.label}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
};

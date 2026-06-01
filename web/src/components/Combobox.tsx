import { useState } from 'react';
import type { KeyboardEvent } from 'react';

type Option = { value: string; label: string };

type Props = {
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
};

export const Combobox = ({ options, value, onChange, placeholder, disabled }: Props) => {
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
        role="combobox"
        aria-expanded={open}
        className="w-full border p-2 rounded mt-1 disabled:bg-gray-100"
        placeholder={placeholder}
        disabled={disabled}
        value={text}
        onFocus={(e) => { setOpen(true); setQuery(selected?.label ?? ''); setHighlight(0); e.currentTarget.select(); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setHighlight(0); }}
        onKeyDown={onKeyDown}
      />
      {open && !disabled && matches.length > 0 && (
        <ul className="absolute z-10 w-full bg-white border rounded mt-1 max-h-60 overflow-auto">
          {matches.map((o, i) => (
            <li key={o.value}>
              <button
                type="button"
                role="option"
                aria-selected={i === highlight}
                className={`block w-full text-left px-2 py-1 hover:bg-gray-100 ${i === highlight ? 'bg-gray-100' : ''}`}
                onMouseDown={() => commit(o)}
              >
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

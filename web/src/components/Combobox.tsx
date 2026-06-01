import { useState } from 'react';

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
  const selected = options.find((o) => o.value === value);
  const text = open ? query : selected?.label ?? '';
  const matches = options
    .filter((o) => o.label.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 50);
  return (
    <div className="relative">
      <input
        className="w-full border p-2 rounded mt-1 disabled:bg-gray-100"
        placeholder={placeholder}
        disabled={disabled}
        value={text}
        onFocus={() => { setOpen(true); setQuery(''); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
      />
      {open && !disabled && matches.length > 0 && (
        <ul className="absolute z-10 w-full bg-white border rounded mt-1 max-h-60 overflow-auto">
          {matches.map((o) => (
            <li key={o.value}>
              <button
                type="button"
                className="block w-full text-left px-2 py-1 hover:bg-gray-100"
                onMouseDown={() => { onChange(o.value); setOpen(false); }}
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

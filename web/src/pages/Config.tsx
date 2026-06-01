import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';

const MAX = 1000;

const ConfigForm = ({ initial }: { initial: string }) => {
  const [prompt, setPrompt] = useState(initial);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const tooLong = prompt.length > MAX;
  const onSave = async () => {
    if (saving) return;
    setSaving(true);
    setStatus('');
    try {
      await api.setCoordinatorPrompt(prompt);
      setStatus('Saved');
    } catch {
      setStatus('Could not save');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="p-8 max-w-2xl space-y-3">
      <h1 className="text-xl font-semibold">Coordinator prompt</h1>
      <p className="text-sm text-gray-600">
        Trip rules injected into flight recommendations. Plain text, no PII.
      </p>
      <textarea
        className="w-full border p-2 rounded h-48 font-mono text-sm"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <div className={`text-xs ${tooLong ? 'text-red-600' : 'text-gray-500'}`}>
        {prompt.length}/{MAX}
      </div>
      {status && <p className="text-sm">{status}</p>}
      <button
        className="bg-black text-white p-2 rounded disabled:opacity-40"
        type="button"
        disabled={tooLong || saving}
        onClick={onSave}
      >
        Save
      </button>
    </div>
  );
};

export const Config = () => {
  const q = useQuery({ queryKey: ['coordinator-prompt'], queryFn: api.getCoordinatorPrompt });
  if (q.isPending) return <p className="p-8">Loading…</p>;
  if (q.isError) return <p className="p-8 text-red-600">Could not load coordinator prompt.</p>;
  return <ConfigForm initial={q.data?.prompt ?? ''} />;
};

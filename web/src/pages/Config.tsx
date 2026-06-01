import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Skeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

const MAX = 1000;
const EXAMPLE = 'Prefer daytime flights, max 1 stop, economy only, no red-eyes.';

const ConfigForm = ({ initial }: { initial: string }) => {
  const toast = useToast();
  const [prompt, setPrompt] = useState(initial);
  const [saving, setSaving] = useState(false);
  const tooLong = prompt.length > MAX;
  const onSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await api.setCoordinatorPrompt(prompt);
      toast.show('Saved', 'success');
    } catch {
      toast.show('Could not save', 'error');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="max-w-2xl space-y-3 p-8">
      <h1 className="text-xl font-semibold">Coordinator prompt</h1>
      <p className="text-sm text-text-muted">
        Trip rules injected into flight recommendations. Plain text, no PII.
      </p>
      <Card>
        <textarea
          className="h-48 w-full rounded border border-border bg-surface p-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          placeholder={EXAMPLE}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <div className={`mt-1 text-xs ${tooLong ? 'text-danger' : 'text-text-muted'}`}>
          {prompt.length}/{MAX}
        </div>
      </Card>
      <Button type="button" disabled={tooLong} loading={saving} onClick={onSave}>
        Save
      </Button>
    </div>
  );
};

export const Config = () => {
  const q = useQuery({ queryKey: ['coordinator-prompt'], queryFn: api.getCoordinatorPrompt });
  if (q.isPending)
    return (
      <div className="p-8">
        <Skeleton className="h-48 w-full" />
      </div>
    );
  if (q.isError) return <p className="p-8 text-danger">Could not load coordinator prompt.</p>;
  return <ConfigForm initial={q.data?.prompt ?? ''} />;
};

import type { ComponentType, ReactNode } from 'react';
import { Inbox } from 'lucide-react';

type IconProps = { className?: string };

type Props = {
  title: string;
  message?: string;
  icon?: ComponentType<IconProps>;
  action?: ReactNode;
};

export const EmptyState = ({ title, message, icon: Icon = Inbox, action }: Props) => (
  <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-surface px-6 py-12 text-center">
    <Icon className="h-8 w-8 text-text-muted" />
    <p className="font-medium text-text">{title}</p>
    {message && <p className="text-sm text-text-muted">{message}</p>}
    {action}
  </div>
);

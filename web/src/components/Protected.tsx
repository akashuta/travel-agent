import type { ReactNode } from 'react';
import { Navigate } from '@tanstack/react-router';
import { useSession } from '../auth';
import { Spinner } from './ui/Spinner';

export const Protected = ({ children }: { children: ReactNode }) => {
  const { data, isPending } = useSession();
  if (isPending)
    return (
      <div className="flex items-center gap-2 p-8 text-text-muted">
        <Spinner /> Loading
      </div>
    );
  if (!data) return <Navigate to="/login" />;
  return <>{children}</>;
};

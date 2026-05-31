import type { ReactNode } from 'react';
import { Navigate } from '@tanstack/react-router';
import { useSession } from '../auth';

export const Protected = ({ children }: { children: ReactNode }) => {
  const { data, isPending } = useSession();
  if (isPending) return <div className="p-8">Loading…</div>;
  if (!data) return <Navigate to="/login" />;
  return <>{children}</>;
};

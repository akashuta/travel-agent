import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { MetricCard } from '../components/MetricCard';
import { StatusBar } from '../components/StatusBar';
import { ActionItems } from '../components/ActionItems';
import { Card } from '../components/ui/Card';
import { Skeleton } from '../components/ui/Skeleton';

export const Dashboard = () => {
  const summaryQ = useQuery({ queryKey: ['summary'], queryFn: api.summary });
  const actionQ = useQuery({ queryKey: ['awaiting-action'], queryFn: api.awaitingAction });
  const s = summaryQ.data?.summary;
  if (summaryQ.isError) return <p className="p-8 text-danger">Could not load the dashboard.</p>;
  if (!s)
    return (
      <div className="p-8">
        <Skeleton className="h-40 w-full" />
      </div>
    );
  return (
    <div className="space-y-6 p-8">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        <MetricCard label="Total" value={s.total} hint="All bookings on record" />
        <MetricCard label="Planned" value={s.planned} hint="In flight, not yet purchased" />
        <MetricCard label="Awaiting employee" value={s.awaitingEmployee} group="awaiting-employee" />
        <MetricCard label="Awaiting coordinator" value={s.awaitingCoordinator} group="awaiting-coordinator" />
        <MetricCard label="Needs attention" value={s.needsAttention} group="needs-attention" />
        <MetricCard label="Purchased" value={s.purchased} group="purchased" />
      </div>
      <Card header="Status distribution">
        <StatusBar byStatus={s.byStatus} />
      </Card>
      <ActionItems
        awaitingEmployee={actionQ.data?.awaitingEmployee ?? []}
        awaitingCoordinator={actionQ.data?.awaitingCoordinator ?? []}
      />
    </div>
  );
};

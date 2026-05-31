import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { MetricCard } from '../components/MetricCard';

export const Dashboard = () => {
  const { data } = useQuery({ queryKey: ['summary'], queryFn: api.summary });
  const s = data?.summary;
  if (!s) return <div className="p-8">Loading…</div>;
  return (
    <div className="p-8 grid grid-cols-2 md:grid-cols-3 gap-4">
      <MetricCard label="Total" value={s.total} />
      <MetricCard label="Planned" value={s.planned} />
      <MetricCard label="Awaiting employee" value={s.awaitingEmployee} />
      <MetricCard label="Awaiting coordinator" value={s.awaitingCoordinator} />
      <MetricCard label="Needs attention" value={s.needsAttention} />
      <MetricCard label="Purchased" value={s.purchased} />
    </div>
  );
};

import { Link } from '@tanstack/react-router';
import type { GroupKey } from '../lib/status';
import { Card } from './ui/Card';

type Props = { label: string; value: number; hint?: string; group?: GroupKey };

const Body = ({ label, value, hint }: { label: string; value: number; hint?: string }) => (
  <>
    <div className="text-2xl font-semibold text-text">{value}</div>
    <div className="text-sm text-text-muted">{label}</div>
    {hint && <div className="mt-1 text-xs text-text-muted">{hint}</div>}
  </>
);

export const MetricCard = ({ label, value, hint, group }: Props) =>
  group ? (
    <Link to="/bookings" search={{ group }} className="block transition-shadow hover:shadow-md">
      <Card>
        <Body label={label} value={value} hint={hint} />
      </Card>
    </Link>
  ) : (
    <Card>
      <Body label={label} value={value} hint={hint} />
    </Card>
  );

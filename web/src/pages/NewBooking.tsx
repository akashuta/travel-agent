import { useState } from 'react';
import type { FormEventHandler } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { Combobox } from '../components/Combobox';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import { validateNewBooking, isValidNewBooking } from '../lib/validation';
import type { FormErrors } from '../lib/validation';

export const NewBooking = () => {
  const nav = useNavigate();
  const toast = useToast();
  const usersQ = useQuery({ queryKey: ['slack-users'], queryFn: api.slackUsers });
  const airportsQ = useQuery({ queryKey: ['airports'], queryFn: api.airports });
  const [form, setForm] = useState({
    employeeSlackId: '',
    departureCity: '',
    destination: '',
    dateFrom: '',
    passportCountry: '',
    baggageOutbound: 'none',
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((prev) => ({ ...prev, [k]: v }));
  const revalidate = () => setErrors(validateNewBooking(form));

  const employeeOptions = (usersQ.data?.users ?? []).map((u) => ({ value: u.id, label: u.name }));
  const cityOptions = (airportsQ.data?.airports ?? []).map((a) => ({
    value: a.city,
    label: `${a.city} — ${a.country} (${a.iata.join('/')})`,
  }));
  const slackDown = usersQ.isError;

  const onSubmit: FormEventHandler<HTMLFormElement> = async (e) => {
    e.preventDefault();
    const found = validateNewBooking(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSubmitting(true);
    try {
      const res = await api.createBooking(form);
      toast.show('Booking created', 'success');
      await nav({ to: '/bookings/$id', params: { id: res.bookingId } });
    } catch {
      toast.show('Could not create booking', 'error');
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="max-w-md space-y-4 p-8">
      <h1 className="text-xl font-semibold">New booking</h1>

      <Field id="employee" label="Employee" hint="Search by Slack display name" error={errors.employeeSlackId}>
        <Combobox
          options={employeeOptions}
          value={form.employeeSlackId}
          onChange={(v) => set('employeeSlackId')(v)}
          placeholder={slackDown ? 'Slack not connected' : 'Type a name…'}
          disabled={slackDown}
          error={Boolean(errors.employeeSlackId)}
        />
      </Field>

      <Field id="departure" label="Departure city" hint="City of origin. Example: London" error={errors.departureCity}>
        <Combobox options={cityOptions} value={form.departureCity} onChange={(v) => set('departureCity')(v)} placeholder="e.g. London" error={Boolean(errors.departureCity)} />
      </Field>

      <Field id="destination" label="Destination" hint="Where they are flying to. Example: Lisbon" error={errors.destination}>
        <Combobox options={cityOptions} value={form.destination} onChange={(v) => set('destination')(v)} placeholder="e.g. Lisbon" error={Boolean(errors.destination)} />
      </Field>

      <Field id="dateFrom" label="Departure date" hint="Today or later" error={errors.dateFrom}>
        <Input type="date" value={form.dateFrom} onChange={(e) => set('dateFrom')(e.target.value)} onBlur={revalidate} error={Boolean(errors.dateFrom)} />
      </Field>

      <Field id="passport" label="Passport country (ISO-2)" hint="Two-letter ISO code. Example: GB" error={errors.passportCountry}>
        <Input type="text" placeholder="e.g. GB" value={form.passportCountry} onChange={(e) => set('passportCountry')(e.target.value.toUpperCase())} onBlur={revalidate} error={Boolean(errors.passportCountry)} />
      </Field>

      <Field id="baggage" label="Outbound baggage" hint="What the employee needs on the outbound leg">
        <Select value={form.baggageOutbound} onChange={(e) => set('baggageOutbound')(e.target.value)}>
          <option value="none">None</option>
          <option value="carry-on">Carry-on</option>
          <option value="checked">Checked</option>
        </Select>
      </Field>

      <Button type="submit" loading={submitting} disabled={!isValidNewBooking(form)}>
        Create
      </Button>
    </form>
  );
};

import { useState } from 'react';
import type { FormEventHandler } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { Combobox } from '../components/Combobox';

export const NewBooking = () => {
  const nav = useNavigate();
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
  const [error, setError] = useState('');
  const set = (k: string) => (v: string) => setForm((prev) => ({ ...prev, [k]: v }));

  const employeeOptions = (usersQ.data?.users ?? []).map((u) => ({ value: u.id, label: u.name }));
  const cityOptions = (airportsQ.data?.airports ?? []).map((a) => ({
    value: a.city,
    label: `${a.city} — ${a.country} (${a.iata.join('/')})`,
  }));
  const slackDown = usersQ.isError;

  const onSubmit: FormEventHandler<HTMLFormElement> = async (e) => {
    e.preventDefault();
    try {
      const res = await api.createBooking(form);
      await nav({ to: '/bookings/$id', params: { id: res.bookingId } });
    } catch {
      setError('Could not create booking');
    }
  };

  return (
    <form onSubmit={onSubmit} className="p-8 max-w-md space-y-3">
      <h1 className="text-xl font-semibold">New booking</h1>

      <label className="block text-sm">
        <span className="text-gray-600">Employee</span>
        <Combobox
          options={employeeOptions}
          value={form.employeeSlackId}
          onChange={set('employeeSlackId')}
          placeholder={slackDown ? 'Slack not connected' : 'Type a name…'}
          disabled={slackDown}
        />
        {slackDown && (
          <span className="text-red-600 text-xs">Slack not connected — cannot list employees</span>
        )}
      </label>

      <label className="block text-sm">
        <span className="text-gray-600">Departure city</span>
        <Combobox options={cityOptions} value={form.departureCity} onChange={set('departureCity')} placeholder="e.g. London" />
      </label>

      <label className="block text-sm">
        <span className="text-gray-600">Destination</span>
        <Combobox options={cityOptions} value={form.destination} onChange={set('destination')} placeholder="e.g. Lisbon" />
      </label>

      <label className="block text-sm">
        <span className="text-gray-600">Departure date</span>
        <input className="w-full border p-2 rounded mt-1" type="date" value={form.dateFrom} onChange={(e) => set('dateFrom')(e.target.value)} />
      </label>

      <label className="block text-sm">
        <span className="text-gray-600">Passport country (ISO-2)</span>
        <input className="w-full border p-2 rounded mt-1" type="text" placeholder="e.g. GB" value={form.passportCountry} onChange={(e) => set('passportCountry')(e.target.value)} />
      </label>

      {error && <p className="text-red-600 text-sm">{error}</p>}
      <button className="bg-black text-white p-2 rounded" type="submit">Create</button>
    </form>
  );
};

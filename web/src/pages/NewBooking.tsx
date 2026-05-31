import { useState } from 'react';
import type { ChangeEventHandler, FormEventHandler } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { api } from '../api';

const FIELDS = [
  { key: 'employeeSlackId', label: 'Employee Slack ID', type: 'text', placeholder: 'e.g. U0A6Q4WSNLW' },
  { key: 'departureCity', label: 'Departure city', type: 'text', placeholder: 'e.g. London' },
  { key: 'destination', label: 'Destination', type: 'text', placeholder: 'e.g. Lisbon' },
  { key: 'dateFrom', label: 'Departure date', type: 'date', placeholder: '' },
  { key: 'passportCountry', label: 'Passport country (ISO-2)', type: 'text', placeholder: 'e.g. GB' },
] as const;

export const NewBooking = () => {
  const nav = useNavigate();
  const [form, setForm] = useState({
    employeeSlackId: '',
    departureCity: '',
    destination: '',
    dateFrom: '',
    passportCountry: '',
    baggageOutbound: 'none',
  });
  const [error, setError] = useState('');
  const set = (k: string): ChangeEventHandler<HTMLInputElement> => (e) =>
    setForm((prev) => ({ ...prev, [k]: e.target.value }));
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
      {FIELDS.map((f) => (
        <label key={f.key} className="block text-sm">
          <span className="text-gray-600">{f.label}</span>
          <input
            className="w-full border p-2 rounded mt-1"
            type={f.type}
            placeholder={f.placeholder}
            value={form[f.key]}
            onChange={set(f.key)}
          />
        </label>
      ))}
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <button className="bg-black text-white p-2 rounded" type="submit">
        Create
      </button>
    </form>
  );
};

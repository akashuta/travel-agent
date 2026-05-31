import { useState } from 'react';
import type { ChangeEventHandler, FormEventHandler } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { api } from '../api';

export const NewBooking = () => {
  const nav = useNavigate();
  const [form, setForm] = useState({ employeeSlackId: '', departureCity: '', destination: '', dateFrom: '', passportCountry: '', baggageOutbound: 'none' });
  const [error, setError] = useState('');
  const set = (k: string): ChangeEventHandler<HTMLInputElement> => (e) => setForm((prev) => ({ ...prev, [k]: e.target.value }));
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
      {(['employeeSlackId', 'departureCity', 'destination', 'dateFrom', 'passportCountry'] as const).map((k) => (
        <input key={k} className="w-full border p-2 rounded" placeholder={k} value={form[k]} onChange={set(k)} />
      ))}
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <button className="bg-black text-white p-2 rounded" type="submit">Create</button>
    </form>
  );
};

import { useState } from 'react';
import type { FormEventHandler } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { signIn } from '../auth';

export const Login = () => {
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const onSubmit: FormEventHandler<HTMLFormElement> = async (e) => {
    e.preventDefault();
    const res = await signIn.email({ email, password });
    if (res.error) setError('Invalid credentials');
    else void nav({ to: '/' });
  };

  return (
    <form onSubmit={onSubmit} className="max-w-sm mx-auto mt-24 space-y-3 p-6 border rounded">
      <h1 className="text-xl font-semibold">HR Login</h1>
      <input
        className="w-full border p-2 rounded"
        placeholder="Email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <input
        className="w-full border p-2 rounded"
        type="password"
        placeholder="Password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <button className="w-full bg-black text-white p-2 rounded" type="submit">
        Sign in
      </button>
    </form>
  );
};

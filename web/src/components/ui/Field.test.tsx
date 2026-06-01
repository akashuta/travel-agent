import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Field } from './Field';
import { Input } from './Input';

describe('Field', () => {
  it('links the label to the control and wires the hint', () => {
    render(
      <Field id="email" label="Email" hint="We never share it">
        <Input />
      </Field>,
    );
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('id', 'email');
    expect(input).toHaveAttribute('aria-describedby', 'email-hint');
    expect(screen.getByText('We never share it')).toBeInTheDocument();
  });

  it('renders an error, points describedby at it, and marks invalid', () => {
    render(
      <Field id="email" label="Email" error="Required">
        <Input />
      </Field>,
    );
    const input = screen.getByLabelText('Email');
    expect(screen.getByText('Required')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'email-error');
  });
});

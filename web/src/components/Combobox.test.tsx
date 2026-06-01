import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Combobox } from './Combobox';

const opts = [
  { value: 'U1', label: 'Alice' },
  { value: 'U2', label: 'Bob' },
  { value: 'U3', label: 'Carol' },
];

describe('Combobox', () => {
  it('filters by typed text and selects by value', () => {
    const onChange = vi.fn();
    render(<Combobox options={opts} value="" onChange={onChange} placeholder="pick" />);
    const input = screen.getByPlaceholderText('pick');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'car' } });
    expect(screen.queryByText('Alice')).toBeNull();
    fireEvent.mouseDown(screen.getByText('Carol'));
    expect(onChange).toHaveBeenCalledWith('U3');
  });

  it('shows the selected label and respects disabled', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Combobox options={opts} value="U2" onChange={onChange} placeholder="pick" />);
    expect(screen.getByDisplayValue('Bob')).toBeInTheDocument();
    rerender(<Combobox options={opts} value="U2" onChange={onChange} placeholder="pick" disabled />);
    expect(screen.getByPlaceholderText('pick')).toBeDisabled();
  });
});

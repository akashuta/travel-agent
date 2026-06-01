import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Card } from './Card';

describe('Card', () => {
  it('renders children', () => {
    render(<Card>body text</Card>);
    expect(screen.getByText('body text')).toBeInTheDocument();
  });

  it('renders header and footer slots when provided', () => {
    render(
      <Card header="Title" footer="Footer">
        body
      </Card>,
    );
    expect(screen.getByText('Title')).toBeInTheDocument();
    expect(screen.getByText('Footer')).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });
});

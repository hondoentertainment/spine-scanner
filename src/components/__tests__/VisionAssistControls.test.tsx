import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import VisionAssistControls from '../VisionAssistControls.tsx';

describe('VisionAssistControls', () => {
  it('starts off and explains that on-device scanning stays private', () => {
    const onToggle = vi.fn();
    render(<VisionAssistControls enabled={false} onToggle={onToggle} />);
    const toggle = screen.getByRole('button', { name: 'Vision Assist' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/fast, private, and free/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /boost with ai vision/i })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it('warns that the shelf frame is sent to the server when enabled', () => {
    render(
      <VisionAssistControls
        enabled
        onToggle={vi.fn()}
        showBoost
        onBoost={vi.fn()}
        notice="Vision Assist isn't configured on the server yet. On-device scanning still works."
      />,
    );
    expect(screen.getByRole('button', { name: 'Vision Assist on' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/captured shelf frame is sent to the server/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /boost with ai vision/i })).toBeInTheDocument();
    expect(screen.getByTestId('vision-assist-notice')).toHaveTextContent(/isn't configured on the server yet/i);
  });
});

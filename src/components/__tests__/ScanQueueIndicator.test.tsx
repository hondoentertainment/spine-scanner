import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ScanQueueIndicator from '../ScanQueueIndicator';
import { scanDedupeKey, type QueuedScan } from '../../offline/scanQueueLogic';

function row(overrides: Partial<QueuedScan> = {}): QueuedScan {
  return {
    id: 'scan-1',
    dedupeKey: scanDedupeKey('9780141036144'),
    isbn: '9780141036144',
    source: 'scan',
    photoBytes: 0,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('ScanQueueIndicator', () => {
  it('stays hidden when nothing is waiting', () => {
    const { container } = render(
      <ScanQueueIndicator items={[]} onRetry={vi.fn()} onDiscard={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a waiting scan', () => {
    render(<ScanQueueIndicator items={[row()]} onRetry={vi.fn()} onDiscard={vi.fn()} />);
    const indicator = screen.getByTestId('scan-queue-indicator');
    expect(indicator).toHaveAttribute('data-state', 'pending');
    expect(indicator).toHaveAttribute('data-pending', '1');
    expect(indicator).toHaveTextContent('1 scan saved on this device');
  });

  it('shows syncing without retry controls', () => {
    render(
      <ScanQueueIndicator
        items={[row({ status: 'syncing' })]}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );
    expect(screen.getByTestId('scan-queue-indicator')).toHaveAttribute('data-state', 'syncing');
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('retries or discards a failed scan', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onDiscard = vi.fn();
    render(
      <ScanQueueIndicator
        items={[row({ status: 'failed', lastError: 'offline' })]}
        onRetry={onRetry}
        onDiscard={onDiscard}
      />,
    );
    expect(screen.getByTestId('scan-queue-indicator')).toHaveAttribute('data-state', 'failed');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onRetry).toHaveBeenCalledWith('scan-1');
    expect(onDiscard).toHaveBeenCalledWith('scan-1');
  });
});

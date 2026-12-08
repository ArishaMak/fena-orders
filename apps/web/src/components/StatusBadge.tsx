import type { PaymentStatus } from '@fena/shared';

const LABELS: Record<PaymentStatus, string> = {
  pending: 'Awaiting payment',
  failed: 'Payment failed',
  paid: 'Paid',
  expired: 'Expired',
  refunded: 'Refunded',
};

/** Text label plus colour: status is never conveyed by colour alone. */
export function StatusBadge({ status }: { status: PaymentStatus }) {
  return <span className={`badge badge-${status}`}>{LABELS[status]}</span>;
}

export const statusLabel = (s: PaymentStatus): string => LABELS[s];

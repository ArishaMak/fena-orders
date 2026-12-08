import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../api/client';
import { useOrder, useOrderEmails, usePayOrder, useRefundOrder } from '../api/queries';
import { useIdentity } from '../state/identity';
import { Countdown } from '../components/Countdown';
import { ErrorMessage } from '../components/ErrorMessage';
import { Money } from '../components/Money';
import { PayButtons } from '../components/PayButtons';
import { PricingSummary } from '../components/PricingSummary';
import { StatusBadge, statusLabel } from '../components/StatusBadge';

export function OrderDetails() {
  const { id = '' } = useParams();
  const { email } = useIdentity();
  const qc = useQueryClient();
  const orderQuery = useOrder(id);
  const order = orderQuery.data;
  const emails = useOrderEmails(order);
  const pay = usePayOrder();
  const refund = useRefundOrder();
  const [confirmingRefund, setConfirmingRefund] = useState(false);

  const recheck = useCallback(
    () => void qc.invalidateQueries({ queryKey: ['order', email, id] }),
    [qc, email, id],
  );

  if (orderQuery.isPending) return <p role="status">Loading order…</p>;
  if (orderQuery.isError || !order) {
    const notFound = orderQuery.error instanceof ApiError && orderQuery.error.status === 404;
    return (
      <section>
        <h1>Order</h1>
        <ErrorMessage error={orderQuery.error} />
        {notFound && <Link to="/orders">Back to my orders</Link>}
      </section>
    );
  }

  const canPay = order.availableActions.includes('pay');
  const canRefund = order.availableActions.includes('refund');
  const busy = pay.isPending || refund.isPending;
  const expectedEmails =
    order.paymentStatus === 'paid' ? 1 : order.paymentStatus === 'refunded' ? 2 : 0;

  return (
    <section aria-labelledby="order-title">
      <p>
        <Link to="/orders">← My orders</Link>
      </p>
      <h1 id="order-title">Order {order.orderNumber}</h1>
      <p className="status-line">
        <StatusBadge status={order.paymentStatus} />
        <span className="hint">
          Placed {new Date(order.createdAt).toLocaleString('en-GB')} · Delivery to{' '}
          {order.deliveryCountry}
        </span>
      </p>

      {order.paymentStatus === 'failed' && canPay && (
        <p className="warn" role="status">
          The payment attempt failed. You can try again until the payment window closes.
        </p>
      )}
      {order.paymentStatus === 'expired' && (
        <p className="warn" role="status">
          This order was not paid in time and has expired. The items were released
          {order.coupon ? ' and your coupon can be used again' : ''}.
        </p>
      )}
      {order.paymentStatus === 'refunded' && (
        <p className="ok-box" role="status">
          This order was refunded in full:{' '}
          <Money minor={order.pricing.totalMinor} currency={order.currency} />.
        </p>
      )}

      {canPay && <Countdown expiresAt={order.expiresAt} onElapsed={recheck} />}

      <h2>Order details</h2>
      <PricingSummary
        currency={order.currency}
        items={order.items}
        coupon={order.coupon}
        pricing={order.pricing}
      />

      {(canPay || canRefund) && <h2>Actions</h2>}
      {canPay && (
        <PayButtons busy={busy} onPay={(outcome) => pay.mutate({ id: order.id, outcome })} />
      )}
      {canRefund && !confirmingRefund && (
        <button type="button" disabled={busy} onClick={() => setConfirmingRefund(true)}>
          Request full refund
        </button>
      )}
      {canRefund && confirmingRefund && (
        <div className="confirm" role="alertdialog" aria-labelledby="refund-q">
          <p id="refund-q">
            Refund <Money minor={order.pricing.totalMinor} currency={order.currency} /> in full?
          </p>
          <div className="actions">
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() =>
                refund.mutate({ id: order.id }, { onSettled: () => setConfirmingRefund(false) })
              }
            >
              Confirm refund
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirmingRefund(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <ErrorMessage error={pay.error ?? refund.error} />

      <h2>Emails sent to you</h2>
      <p className="hint">
        A simulated mailbox: emails are sent by a background worker shortly after the event.
      </p>
      {emails.data && emails.data.length > 0 ? (
        <ul className="mails">
          {emails.data.map((m) => (
            <li key={m.id}>
              <details>
                <summary>
                  {m.subject}{' '}
                  <span className="hint">({new Date(m.sentAt).toLocaleTimeString('en-GB')})</span>
                </summary>
                <pre>{m.body}</pre>
              </details>
            </li>
          ))}
        </ul>
      ) : expectedEmails > 0 ? (
        <p role="status">Email is on its way (queued, delivery can be retried automatically)…</p>
      ) : (
        <p>No emails yet. A confirmation is sent after a successful payment.</p>
      )}

      <h2>History</h2>
      <ol className="history">
        {order.statusHistory.map((h, i) => (
          <li key={i}>
            <time dateTime={h.at}>{new Date(h.at).toLocaleTimeString('en-GB')}</time>{' '}
            {h.from ? `${statusLabel(h.from)} → ` : ''}
            <strong>{statusLabel(h.to)}</strong>
            {h.reason ? <span className="hint"> ({h.reason})</span> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

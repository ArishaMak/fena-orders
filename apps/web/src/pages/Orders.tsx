import { Link } from 'react-router-dom';
import { useOrders } from '../api/queries';
import { ErrorMessage } from '../components/ErrorMessage';
import { Money } from '../components/Money';
import { StatusBadge } from '../components/StatusBadge';

export function Orders() {
  const orders = useOrders();
  const rows = orders.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section aria-labelledby="orders-title">
      <h1 id="orders-title">My orders</h1>
      {orders.isPending && <p role="status">Loading orders…</p>}
      <ErrorMessage error={orders.error} />
      {orders.data && rows.length === 0 && (
        <p>
          You have no orders yet. <Link to="/">Browse products</Link>
        </p>
      )}
      {rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Order</th>
              <th>Placed</th>
              <th>Status</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <td data-label="Order">
                  <Link to={`/orders/${o.id}`}>{o.orderNumber}</Link>
                </td>
                <td data-label="Placed">{new Date(o.createdAt).toLocaleString('en-GB')}</td>
                <td data-label="Status">
                  <StatusBadge status={o.paymentStatus} />
                </td>
                <td data-label="Total">
                  <Money minor={o.pricing.totalMinor} currency={o.currency} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {orders.hasNextPage && (
        <button
          type="button"
          disabled={orders.isFetchingNextPage}
          onClick={() => void orders.fetchNextPage()}
        >
          {orders.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </section>
  );
}

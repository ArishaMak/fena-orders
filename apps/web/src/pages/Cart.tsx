import { Link } from 'react-router-dom';
import { ORDER_LIMITS } from '@fena/shared';
import { useProducts, useProfile } from '../api/queries';
import { useCart } from '../state/cart';
import { ErrorMessage } from '../components/ErrorMessage';
import { Money } from '../components/Money';
import { QuantityInput } from '../components/QuantityInput';

export function Cart() {
  const { lines, dispatch } = useCart();
  const profile = useProfile();
  const products = useProducts();
  const currency = profile.data?.orderCurrency;
  const byId = new Map((products.data ?? []).map((p) => [p.id, p]));

  if (lines.length === 0) {
    return (
      <section aria-labelledby="cart-title">
        <h1 id="cart-title">Your cart</h1>
        <p>Your cart is empty.</p>
        <Link to="/" className="button">
          Browse products
        </Link>
      </section>
    );
  }

  const rows = lines.map((l) => {
    const p = byId.get(l.productId);
    return { line: l, product: p, unit: typeof p?.priceMinor === 'number' ? p.priceMinor : null };
  });
  const blocked = rows.some((r) => !r.product || r.unit === null);
  const estimate = rows.reduce((sum, r) => sum + (r.unit ?? 0) * r.line.quantity, 0);

  return (
    <section aria-labelledby="cart-title">
      <h1 id="cart-title">Your cart</h1>
      <ErrorMessage error={products.error} />
      {products.isPending && <p role="status">Loading…</p>}
      {currency && products.data && (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Price</th>
                <th>Quantity</th>
                <th>Line total</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ line, product, unit }) => (
                <tr key={line.productId}>
                  <td data-label="Product">
                    {product ? product.name : <span className="bad">No longer available</span>}
                    {product && unit === null && (
                      <span className="bad"> (not available in {currency})</span>
                    )}
                  </td>
                  <td data-label="Price">
                    {unit !== null ? <Money minor={unit} currency={currency} /> : '—'}
                  </td>
                  <td data-label="Quantity">
                    <label className="sr-only" htmlFor={`cq-${line.productId}`}>
                      Quantity of {product?.name ?? line.productId}
                    </label>
                    <QuantityInput
                      id={`cq-${line.productId}`}
                      value={line.quantity}
                      onCommit={(quantity) =>
                        dispatch({ type: 'set', productId: line.productId, quantity })
                      }
                    />
                  </td>
                  <td data-label="Line total">
                    {unit !== null ? (
                      <Money minor={unit * line.quantity} currency={currency} />
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="link"
                      aria-label={`Remove ${product?.name ?? line.productId}`}
                      onClick={() => dispatch({ type: 'remove', productId: line.productId })}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="summary">
            Subtotal before discounts and VAT: <Money minor={estimate} currency={currency} />
          </p>
          <p className="hint">
            The final amount, with coupon and VAT, is calculated by the server at checkout.
          </p>
          {blocked && (
            <p className="error" role="alert">
              Remove unavailable products to continue.
            </p>
          )}
          <div className="actions">
            {blocked ? (
              <button type="button" className="primary" disabled>
                Go to checkout
              </button>
            ) : (
              <Link to="/checkout" className="button primary">
                Go to checkout
              </Link>
            )}
            <button type="button" onClick={() => dispatch({ type: 'clear' })}>
              Empty cart
            </button>
          </div>
        </>
      )}
    </section>
  );
}

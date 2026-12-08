import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isCouponError } from '../api/errors';
import { useCreateOrder, useProfile, useQuote } from '../api/queries';
import { useIdempotencyKey } from '../hooks/useIdempotencyKey';
import { useCart } from '../state/cart';
import { CouponInput } from '../components/CouponInput';
import { ErrorMessage } from '../components/ErrorMessage';
import { PricingSummary } from '../components/PricingSummary';

export function Checkout() {
  const { lines, dispatch } = useCart();
  const navigate = useNavigate();
  const profile = useProfile();
  const [coupon, setCoupon] = useState<string | undefined>();
  const quote = useQuote(lines, coupon);
  const createOrder = useCreateOrder();
  const key = useIdempotencyKey(JSON.stringify({ lines, coupon: coupon ?? null }));

  if (lines.length === 0 && !createOrder.isSuccess) {
    return (
      <section aria-labelledby="checkout-title">
        <h1 id="checkout-title">Checkout</h1>
        <p>Your cart is empty.</p>
        <Link to="/" className="button">
          Browse products
        </Link>
      </section>
    );
  }

  const couponFailed = coupon !== undefined && isCouponError(quote.error);
  const canPlace = !!quote.data && !quote.isError && !quote.isFetching && !createOrder.isPending;

  function place() {
    createOrder.mutate(
      { lines, couponCode: coupon, key },
      {
        onSuccess: (order) => {
          dispatch({ type: 'clear' });
          navigate(`/orders/${order.id}`);
        },
      },
    );
  }

  return (
    <section aria-labelledby="checkout-title">
      <h1 id="checkout-title">Checkout</h1>
      {profile.data && (
        <p className="hint">
          Delivery to {profile.data.deliveryCountry}. Prices in {profile.data.orderCurrency}. Orders
          must be paid within 10 minutes, otherwise they expire and the items are released.
        </p>
      )}

      <CouponInput
        applied={coupon}
        suggestions={profile.data?.coupons ?? []}
        onApply={setCoupon}
        onRemove={() => setCoupon(undefined)}
      />
      {couponFailed && <ErrorMessage error={quote.error} />}

      {quote.isPending && <p role="status">Calculating your total…</p>}
      {quote.isError && !couponFailed && <ErrorMessage error={quote.error} />}
      {quote.data && !couponFailed && (
        <PricingSummary
          currency={quote.data.currency}
          items={quote.data.items}
          coupon={quote.data.coupon}
          pricing={quote.data.pricing}
        />
      )}

      <ErrorMessage error={createOrder.error} />
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={!canPlace || couponFailed}
          onClick={place}
        >
          {createOrder.isPending ? 'Placing order…' : 'Place order'}
        </button>
        <Link to="/cart" className="button">
          Back to cart
        </Link>
      </div>
      <p className="hint">
        Placing the order reserves the items for 10 minutes. You pay on the next screen.
      </p>
    </section>
  );
}

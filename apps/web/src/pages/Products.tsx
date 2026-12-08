import { useState } from 'react';
import type { ProductDto } from '@fena/shared';
import { ORDER_LIMITS } from '@fena/shared';
import { useProducts, useProfile } from '../api/queries';
import { useCart } from '../state/cart';
import { ErrorMessage } from '../components/ErrorMessage';
import { Money } from '../components/Money';
import { QuantityInput } from '../components/QuantityInput';

function stockLabel(p: ProductDto): string {
  if (p.inStock > 0) return `In stock (${p.inStock})`;
  return p.allowSellingWhenOutOfStock ? 'Out of stock, available on backorder' : 'Out of stock';
}

function ProductCard({ product, currency }: { product: ProductDto; currency: 'GBP' | 'EUR' }) {
  const { lines, dispatch, isFull } = useCart();
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const inCart = lines.find((l) => l.productId === product.id)?.quantity ?? 0;
  const priced = typeof product.priceMinor === 'number';
  const cannotAdd = !product.available || !priced || (isFull && inCart === 0);

  return (
    <article className="card product" aria-labelledby={`p-${product.id}`}>
      <h2 id={`p-${product.id}`}>{product.name}</h2>
      <p>{product.shortDescription}</p>
      <p className="meta">
        {product.category && <span className="tag">{product.category}</span>}
        <span className={product.available ? 'ok' : 'bad'}>{stockLabel(product)}</span>
      </p>
      <p className="price">
        {priced ? (
          <>
            <Money minor={product.priceMinor!} currency={currency} /> <small>excl. VAT</small>
          </>
        ) : (
          <span className="bad">Not available in {currency}</span>
        )}
      </p>
      <div className="row">
        <label htmlFor={`q-${product.id}`}>Quantity</label>
        <QuantityInput id={`q-${product.id}`} value={qty} onCommit={setQty} />
        <button
          type="button"
          className="primary"
          disabled={cannotAdd}
          onClick={() => {
            dispatch({ type: 'add', productId: product.id, quantity: qty });
            setAdded(true);
          }}
        >
          Add to cart
        </button>
      </div>
      <p className="hint" role="status">
        {added && inCart > 0 ? 'Added to cart. ' : ''}
        {inCart > 0 ? `In your cart: ${inCart}` : ''}
        {isFull && inCart === 0
          ? `Your cart is full (${ORDER_LIMITS.MAX_LINES} different products).`
          : ''}
      </p>
    </article>
  );
}

export function Products() {
  const profile = useProfile();
  const products = useProducts();
  const currency = profile.data?.orderCurrency;

  return (
    <section aria-labelledby="products-title">
      <h1 id="products-title">Products</h1>
      {profile.isPending || products.isPending ? <p role="status">Loading products…</p> : null}
      <ErrorMessage error={profile.error ?? products.error} />
      {currency && products.data && (
        <>
          <p className="hint">
            Prices are in {currency} and exclude VAT. VAT for delivery to{' '}
            {profile.data!.deliveryCountry} is added at checkout.
          </p>
          <div className="grid">
            {products.data.map((p) => (
              <ProductCard key={p.id} product={p} currency={currency} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

import type { Currency, OrderDto } from '@fena/shared';
import { Money } from './Money';

const rate = (bps: number) => `${bps / 100}%`.replace(/\.0+%$/, '%');

/** Items, discount, VAT and total payable: the review required by 7.1. Used for quote and order. */
export function PricingSummary({
  currency,
  items,
  coupon,
  pricing,
}: {
  currency: Currency;
  items: OrderDto['items'];
  coupon: OrderDto['coupon'];
  pricing: OrderDto['pricing'];
}) {
  return (
    <>
      <table className="table">
        <thead>
          <tr>
            <th>Product</th>
            <th>Unit price</th>
            <th>Qty</th>
            <th>Net</th>
            <th>Discount</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.productId}>
              <td data-label="Product">{i.name}</td>
              <td data-label="Unit price">
                <Money minor={i.unitPriceMinor} currency={currency} />
              </td>
              <td data-label="Qty">{i.quantity}</td>
              <td data-label="Net">
                <Money minor={i.lineNetMinor} currency={currency} />
              </td>
              <td data-label="Discount">
                {i.lineDiscountMinor > 0 ? (
                  <Money minor={-i.lineDiscountMinor} currency={currency} />
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="totals">
        <div>
          <dt>Subtotal</dt>
          <dd>
            <Money minor={pricing.subtotalMinor} currency={currency} />
          </dd>
        </div>
        {pricing.discountMinor > 0 && (
          <div>
            <dt>Discount{coupon ? ` (${coupon.code}, ${coupon.discountPercentage}%)` : ''}</dt>
            <dd>
              <Money minor={-pricing.discountMinor} currency={currency} />
            </dd>
          </div>
        )}
        <div>
          <dt>VAT ({rate(pricing.vatBps)})</dt>
          <dd>
            <Money minor={pricing.vatMinor} currency={currency} />
          </dd>
        </div>
        <div className="grand">
          <dt>Total payable</dt>
          <dd>
            <Money minor={pricing.totalMinor} currency={currency} />
          </dd>
        </div>
      </dl>
    </>
  );
}

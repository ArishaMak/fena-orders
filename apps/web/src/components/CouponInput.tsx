import { useState } from 'react';

interface Props {
  applied?: string;
  suggestions: { code: string; discountPercentage: number }[];
  onApply: (code: string) => void;
  onRemove: () => void;
}

export function CouponInput({ applied, suggestions, onApply, onRemove }: Props) {
  const [draft, setDraft] = useState('');

  if (applied) {
    return (
      <div className="coupon">
        <span>
          Coupon <strong>{applied}</strong>
        </span>
        <button type="button" className="link" onClick={onRemove}>
          Remove coupon
        </button>
      </div>
    );
  }

  return (
    <div className="coupon">
      <div className="row">
        <label htmlFor="coupon-code">Discount coupon</label>
        <input
          id="coupon-code"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="e.g. WELCOME10"
          autoComplete="off"
        />
        <button type="button" disabled={draft.trim() === ''} onClick={() => onApply(draft.trim())}>
          Apply coupon
        </button>
      </div>
      {suggestions.length > 0 && (
        <p className="hint">
          Your coupons:{' '}
          {suggestions.map((c) => (
            <button key={c.code} type="button" className="chip" onClick={() => setDraft(c.code)}>
              {c.code} (−{c.discountPercentage}%)
            </button>
          ))}
        </p>
      )}
    </div>
  );
}

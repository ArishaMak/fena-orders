import { useEffect, useState } from 'react';
import { ORDER_LIMITS } from '@fena/shared';

interface Props {
  id: string;
  /** Committed quantity. */
  value: number;
  onCommit: (quantity: number) => void;
}

/**
 * Number field with a text draft. While typing, an empty or half-typed value is allowed (you can
 * clear the field and type a new number); every valid number is committed immediately, clamped
 * to the allowed range, and the field is normalised when it loses focus.
 */
export function QuantityInput({ id, value, onCommit }: Props) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  return (
    <input
      id={id}
      type="number"
      inputMode="numeric"
      min={1}
      max={ORDER_LIMITS.MAX_QUANTITY}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number.parseInt(e.target.value, 10);
        if (Number.isInteger(n) && n >= 1) onCommit(Math.min(ORDER_LIMITS.MAX_QUANTITY, n));
      }}
      onBlur={() => setDraft(String(value))}
    />
  );
}

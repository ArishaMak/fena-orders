import { createContext, useContext, useEffect, useMemo, useReducer, type ReactNode } from 'react';
import { ORDER_LIMITS } from '@fena/shared';

export interface CartLine {
  productId: string;
  quantity: number;
}

export type CartAction =
  | { type: 'add'; productId: string; quantity: number }
  | { type: 'set'; productId: string; quantity: number }
  | { type: 'remove'; productId: string }
  | { type: 'clear' };

const clamp = (q: number) => Math.min(ORDER_LIMITS.MAX_QUANTITY, Math.max(0, Math.floor(q)));

/** Pure and exported so the business limits (A20) are unit-tested. */
export function cartReducer(state: CartLine[], action: CartAction): CartLine[] {
  switch (action.type) {
    case 'add': {
      const qty = clamp(action.quantity);
      if (qty < 1) return state;
      const existing = state.find((l) => l.productId === action.productId);
      if (existing) {
        return state.map((l) =>
          l.productId === action.productId ? { ...l, quantity: clamp(l.quantity + qty) } : l,
        );
      }
      if (state.length >= ORDER_LIMITS.MAX_LINES) return state; // cart full
      return [...state, { productId: action.productId, quantity: qty }];
    }
    case 'set': {
      const qty = clamp(action.quantity);
      if (qty < 1) return state.filter((l) => l.productId !== action.productId);
      return state.map((l) => (l.productId === action.productId ? { ...l, quantity: qty } : l));
    }
    case 'remove':
      return state.filter((l) => l.productId !== action.productId);
    case 'clear':
      return [];
  }
}

const STORAGE_KEY = 'fena.cart';

function load(): CartLine[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (l): l is CartLine =>
          typeof l?.productId === 'string' &&
          Number.isInteger(l.quantity) &&
          l.quantity >= 1 &&
          l.quantity <= ORDER_LIMITS.MAX_QUANTITY,
      )
      .slice(0, ORDER_LIMITS.MAX_LINES);
  } catch {
    return [];
  }
}

interface CartValue {
  lines: CartLine[];
  count: number;
  isFull: boolean;
  dispatch: (a: CartAction) => void;
}

const CartContext = createContext<CartValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, dispatch] = useReducer(cartReducer, undefined, load);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
    } catch {
      /* storage unavailable (private mode): the cart simply lives in memory */
    }
  }, [lines]);

  const value = useMemo<CartValue>(
    () => ({
      lines,
      count: lines.reduce((n, l) => n + l.quantity, 0),
      isFull: lines.length >= ORDER_LIMITS.MAX_LINES,
      dispatch,
    }),
    [lines],
  );
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('CartProvider is missing');
  return ctx;
}

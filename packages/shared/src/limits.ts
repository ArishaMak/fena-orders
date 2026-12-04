/** Business and safety limits (A20). Enforced by the API boundary and by the pricing function. */
export const ORDER_LIMITS = {
  MAX_LINES: 20,
  MAX_QUANTITY: 99,
  /** 1,000,000.00 in major units. Keeps every intermediate product far below 2^53. */
  MAX_UNIT_PRICE_MINOR: 100_000_000,
} as const;

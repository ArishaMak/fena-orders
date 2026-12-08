import { formatMinor, type Currency } from '@fena/shared';

export function Money({ minor, currency }: { minor: number; currency: Currency }) {
  return <span className="money">{formatMinor(minor, currency)}</span>;
}

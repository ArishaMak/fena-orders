import type { Currency } from '@fena/shared';

export interface OrderConfirmationTemplateInput {
  orderNumber: string;
  orderId: string;
  customerEmail: string;
  currency: Currency;
  totalMinor: number;
  itemsCount?: number;
}

export interface OrderRefundedTemplateInput {
  orderNumber: string;
  orderId: string;
  customerEmail: string;
  currency: Currency;
  refundedAmountMinor: number;
}

export interface RenderedEmail {
  subject: string;
  body: string;
}

function formatMinorAmount(amountMinor: number, currency: Currency): string {
  const major = (amountMinor / 100).toFixed(2);
  return `${major} ${currency}`;
}

export function renderOrderConfirmationEmail(input: OrderConfirmationTemplateInput): RenderedEmail {
  const formattedTotal = formatMinorAmount(input.totalMinor, input.currency);
  const itemsLine =
    typeof input.itemsCount === 'number' ? `Items count: ${input.itemsCount}\n` : '';

  return {
    subject: `Order ${input.orderNumber} confirmed`,
    body: [
      `Thank you for your payment!`,
      `Order number: ${input.orderNumber}`,
      `Order ID: ${input.orderId}`,
      itemsLine.trimEnd(),
      `Total paid: ${formattedTotal}`,
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

export function renderOrderRefundedEmail(input: OrderRefundedTemplateInput): RenderedEmail {
  const formattedAmount = formatMinorAmount(input.refundedAmountMinor, input.currency);

  return {
    subject: `Refund issued for order ${input.orderNumber}`,
    body: [
      `Your refund has been processed.`,
      `Order number: ${input.orderNumber}`,
      `Order ID: ${input.orderId}`,
      `Refunded amount: ${formattedAmount}`,
    ].join('\n'),
  };
}

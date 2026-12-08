// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OrderDto } from '@fena/shared';
import { startHarness, type Harness } from './harness';
import { order, post } from '../helpers/api';

let h: Harness;
const MIN = 60_000;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  cleanup();
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
});
afterEach(() => cleanup());

const signIn = async (user: ReturnType<typeof userEvent.setup>, email: string) => {
  await user.click(await screen.findByRole('button', { name: email }));
  await screen.findByRole('heading', { name: 'Products' });
};

const card = (name: string) => screen.getByRole('article', { name });

const addToCart = async (user: ReturnType<typeof userEvent.setup>, product: string, qty = 1) => {
  const c = within(await screen.findByRole('article', { name: product }));
  if (qty !== 1) {
    const input = c.getByLabelText('Quantity');
    await user.clear(input);
    await user.type(input, String(qty));
  }
  await user.click(c.getByRole('button', { name: 'Add to cart' }));
};

const badge = (container: HTMLElement) => container.querySelector('.badge')?.textContent;
const ordersInDb = () => h.db.database.col.orders.countDocuments();
const stock = async (id: string) =>
  (await h.db.database.col.products.findOne({ _id: id }))!.inStock;

/** Signs in, fills the cart with a sofa and two mugs and places the order through the UI. */
async function placeOrderThroughUi(user: ReturnType<typeof userEvent.setup>) {
  const view = h.mount('/');
  await signIn(user, 'alice@example.com');
  await addToCart(user, 'Corner Sofa');
  await addToCart(user, 'Ceramic Mug', 2);
  await user.click(screen.getByRole('link', { name: /^Cart/ }));
  await user.click(await screen.findByRole('link', { name: 'Go to checkout' }));
  await screen.findByText('Total payable');
  await user.click(screen.getByRole('button', { name: 'Place order' }));
  await screen.findByRole('heading', { name: /^Order FN-/ });
  return view;
}

describe('identity', () => {
  it('rejects malformed and unknown emails with a clear message', async () => {
    const user = userEvent.setup();
    h.mount('/');
    await user.type(await screen.findByLabelText('Email address'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Please enter a valid email address.')).toBeTruthy();

    await user.clear(screen.getByLabelText('Email address'));
    await user.type(screen.getByLabelText('Email address'), 'ghost@example.com');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/could not find a customer/i)).toBeTruthy();
  });

  it('shows who is signed in with currency and country, and remembers it after a reload', async () => {
    const user = userEvent.setup();
    const first = h.mount('/');
    await signIn(user, 'alice@example.com');
    expect(await screen.findByText(/Alice Smith · alice@example.com · GBP · GB/)).toBeTruthy();

    first.unmount();
    h.mount('/');
    expect(await screen.findByRole('heading', { name: 'Products' })).toBeTruthy(); // no sign-in screen
  });

  it('"Switch customer" returns to the sign-in screen', async () => {
    const user = userEvent.setup();
    h.mount('/');
    await signIn(user, 'alice@example.com');
    await user.click(screen.getByRole('button', { name: 'Switch customer' }));
    expect(await screen.findByRole('heading', { name: 'Who is shopping?' })).toBeTruthy();
  });
});

describe('products', () => {
  it('shows prices in the customer currency and the stock situation of each product', async () => {
    const user = userEvent.setup();
    h.mount('/');
    await signIn(user, 'alice@example.com');
    await screen.findByRole('article', { name: 'Corner Sofa' });

    expect(within(card('Corner Sofa')).getByText('£899.00')).toBeTruthy();
    expect(within(card('Vintage Lamp')).getByText('Out of stock')).toBeTruthy();
    expect(
      within(card('Vintage Lamp')).getByRole('button', { name: 'Add to cart' }),
    ).toHaveProperty('disabled', true);
    const preorder = within(card('Game Console (pre-order)'));
    expect(preorder.getByText(/backorder/i)).toBeTruthy();
    expect(preorder.getByRole('button', { name: 'Add to cart' })).toHaveProperty('disabled', false);
  });

  it('an Irish customer sees EUR prices; a product without a EUR price cannot be added', async () => {
    const user = userEvent.setup();
    h.mount('/');
    await signIn(user, 'charlie@example.com');
    await screen.findByRole('article', { name: 'Corner Sofa' });
    expect(within(card('Corner Sofa')).getByText('€1,049.00')).toBeTruthy();
    const adapter = within(card('UK Plug Adapter'));
    expect(adapter.getByText('Not available in EUR')).toBeTruthy();
    expect(adapter.getByRole('button', { name: 'Add to cart' })).toHaveProperty('disabled', true);
  });
});

describe('cart', () => {
  it('adds products, lets you clear and retype a quantity, and remove lines', async () => {
    const user = userEvent.setup();
    h.mount('/');
    await signIn(user, 'alice@example.com');
    await addToCart(user, 'Ceramic Mug', 3); // clear + type works (no stuck "1")
    await addToCart(user, 'Corner Sofa');
    expect(screen.getByRole('link', { name: /^Cart.*4/ })).toBeTruthy();

    await user.click(screen.getByRole('link', { name: /^Cart/ }));
    const qty = await screen.findByLabelText('Quantity of Ceramic Mug');
    expect((qty as HTMLInputElement).value).toBe('3');
    await user.clear(qty);
    await user.type(qty, '5');
    await waitFor(() => expect(screen.getByRole('link', { name: /^Cart.*6/ })).toBeTruthy());
    expect(screen.getByText('£44.95')).toBeTruthy(); // 5 x £8.99 line total

    await user.click(screen.getByRole('button', { name: /Remove Corner Sofa/ }));
    await waitFor(() => expect(screen.queryByText('Corner Sofa')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Empty cart' }));
    expect(await screen.findByText('Your cart is empty.')).toBeTruthy();
  });

  it('keeps the cart after a reload', async () => {
    const user = userEvent.setup();
    const first = h.mount('/');
    await signIn(user, 'alice@example.com');
    await addToCart(user, 'Ceramic Mug', 2);
    first.unmount();
    h.mount('/cart');
    expect(await screen.findByLabelText('Quantity of Ceramic Mug')).toBeTruthy();
  });
});

describe('checkout and placing an order', () => {
  it('previews the exact server-calculated total, applies and removes a coupon', async () => {
    const user = userEvent.setup();
    h.mount('/');
    await signIn(user, 'alice@example.com');
    await addToCart(user, 'Corner Sofa');
    await addToCart(user, 'Ceramic Mug', 2);
    await user.click(screen.getByRole('link', { name: /^Cart/ }));
    await user.click(await screen.findByRole('link', { name: 'Go to checkout' }));

    await screen.findByText('Total payable');
    expect(screen.getByText('£1,100.38')).toBeTruthy(); // 916.98 + 20 % VAT 183.40
    expect(screen.getByText('VAT (20%)')).toBeTruthy();

    // the customer's usable coupons are offered; the expired one is not
    expect(screen.getByRole('button', { name: /WELCOME10/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /OLD50/ })).toBeNull();

    await user.type(screen.getByLabelText('Discount coupon'), 'welcome10');
    await user.click(screen.getByRole('button', { name: 'Apply coupon' }));
    expect(await screen.findByText('Discount (WELCOME10, 10%)')).toBeTruthy();
    expect(screen.getByText('£990.34')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Remove coupon' }));
    expect(await screen.findByText('£1,100.38')).toBeTruthy();
  });

  it('explains an unusable coupon and blocks ordering until it is removed', async () => {
    const user = userEvent.setup();
    h.mount('/');
    await signIn(user, 'alice@example.com');
    await addToCart(user, 'Ceramic Mug');
    await user.click(screen.getByRole('link', { name: /^Cart/ }));
    await user.click(await screen.findByRole('link', { name: 'Go to checkout' }));
    await screen.findByText('Total payable');

    await user.type(screen.getByLabelText('Discount coupon'), 'FURN20'); // furniture coupon, only a mug in cart
    await user.click(screen.getByRole('button', { name: 'Apply coupon' }));
    expect(
      await screen.findByText('This coupon does not apply to any product in your cart.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Place order' })).toHaveProperty('disabled', true);

    await user.click(screen.getByRole('button', { name: 'Remove coupon' }));
    await screen.findByText('Total payable');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Place order' })).toHaveProperty('disabled', false),
    );
  });

  it('places the order: reserves stock, empties the cart, shows the order with a countdown', async () => {
    const user = userEvent.setup();
    await placeOrderThroughUi(user);

    expect(await screen.findByText('Awaiting payment', { selector: '.badge' })).toBeTruthy();
    expect(screen.getByRole('timer').textContent).toMatch(/Pay within\s*(09:5\d|10:00)/);
    expect(screen.getAllByText('£1,100.38').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Simulate successful payment' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Request full refund' })).toBeNull();

    expect(await ordersInDb()).toBe(1);
    expect(await stock('prod_sofa')).toBe(4);
    expect(screen.queryByRole('link', { name: /^Cart.*\d/ })).toBeNull(); // cart badge gone
  });

  it('a double click on "Place order" creates exactly one order', async () => {
    const user = userEvent.setup();
    h.mount('/');
    await signIn(user, 'alice@example.com');
    await addToCart(user, 'Ceramic Mug');
    await user.click(screen.getByRole('link', { name: /^Cart/ }));
    await user.click(await screen.findByRole('link', { name: 'Go to checkout' }));
    await screen.findByText('Total payable');

    await user.dblClick(screen.getByRole('button', { name: 'Place order' }));
    await screen.findByRole('heading', { name: /^Order FN-/ });
    expect(await ordersInDb()).toBe(1);
    expect(await stock('prod_mug')).toBe(99);
  });

  it('tells the customer when someone else took the last unit, and keeps the cart', async () => {
    const user = userEvent.setup();
    h.mount('/');
    await signIn(user, 'alice@example.com');
    await addToCart(user, 'Limited Edition Chair');
    await user.click(screen.getByRole('link', { name: /^Cart/ }));
    await user.click(await screen.findByRole('link', { name: 'Go to checkout' }));
    await screen.findByText('Total payable'); // the preview does not reserve stock

    await post(h.api, order('dana@example.com', [['prod_limited_chair', 1]])); // another buyer wins

    await user.click(screen.getByRole('button', { name: 'Place order' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      'Not enough stock for "Limited Edition Chair": you asked for 1, only 0 left.',
    );
    expect(screen.getByRole('heading', { name: 'Checkout' })).toBeTruthy(); // still here
    expect(await ordersInDb()).toBe(1); // only dana's
  });
});

describe('paying, email and refund', () => {
  it('a failed payment can be retried; success shows refund, and the email arrives asynchronously', async () => {
    const user = userEvent.setup();
    const view = await placeOrderThroughUi(user);

    await user.click(screen.getByRole('button', { name: 'Simulate failed payment' }));
    expect(await screen.findByText('Payment failed', { selector: '.badge' })).toBeTruthy();
    expect(screen.getByText(/payment attempt failed/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Simulate successful payment' })).toBeTruthy(); // retry allowed

    await user.click(screen.getByRole('button', { name: 'Simulate successful payment' }));
    await waitFor(() => expect(badge(view.container)).toBe('Paid'));
    expect(screen.queryByRole('button', { name: 'Simulate successful payment' })).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
    expect(screen.getByRole('button', { name: 'Request full refund' })).toBeTruthy();

    // payment is complete, the email is NOT sent yet: it is the worker's job
    expect(await screen.findByText(/Email is on its way/)).toBeTruthy();
    expect(await h.db.database.col.emails.countDocuments()).toBe(0);

    await h.worker.worker.consumer.drain();
    const mail = await screen.findByText(/Order FN-[A-Z0-9]+ confirmed/);
    await userEvent.setup().click(mail);
    expect(await screen.findByText(/Amount paid: £1,100\.38/)).toBeTruthy();

    // history: created, pending -> failed, failed -> paid
    const history = within(
      screen.getByRole('heading', { name: 'History' }).nextElementSibling as HTMLElement,
    );
    const entries = history.getAllByRole('listitem').map((li) => li.textContent ?? '');
    expect(entries).toHaveLength(3);
    expect(entries[1]).toContain('Awaiting payment → Payment failed');
    expect(entries[2]).toContain('Payment failed → Paid');
  });

  it('refund: asks for confirmation, then shows refunded, restores stock and sends the refund email', async () => {
    const user = userEvent.setup();
    const view = await placeOrderThroughUi(user);
    await user.click(screen.getByRole('button', { name: 'Simulate successful payment' }));
    await user.click(await screen.findByRole('button', { name: 'Request full refund' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Refund £1,100.38 in full?');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(await h.db.database.col.orders.countDocuments({ paymentStatus: 'refunded' })).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Request full refund' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Confirm refund',
      }),
    );

    await waitFor(() => expect(badge(view.container)).toBe('Refunded'));
    expect(view.container.textContent).toContain('refunded in full: £1,100.38');
    expect(screen.queryByRole('button', { name: 'Request full refund' })).toBeNull();
    expect(await stock('prod_sofa')).toBe(5);

    await h.worker.worker.consumer.drain();
    expect(await screen.findByText(/Order FN-[A-Z0-9]+ refunded/)).toBeTruthy();
    expect(await screen.findByText(/Order FN-[A-Z0-9]+ confirmed/)).toBeTruthy();
  });
});

describe('expiry is visible without any user action', () => {
  const createViaApi = async () => {
    const res = await post(h.api, order('alice@example.com', [['prod_sofa', 1]], 'WELCOME10'));
    return res.json() as OrderDto;
  };

  it('the page flips to "Expired" by itself once the window has closed (before the scheduler runs)', async () => {
    const o = await createViaApi();
    localStorage.setItem('fena.email', 'alice@example.com');
    const view = h.mount(`/orders/${o.id}`);
    expect(await screen.findByText('Awaiting payment', { selector: '.badge' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Simulate successful payment' })).toBeTruthy();

    h.clock.advance(10 * MIN); // time passes; nobody clicks anything, the scheduler has not run
    await waitFor(() => expect(badge(view.container)).toBe('Expired'));
    expect(screen.getByText(/not paid in time and has expired/)).toBeTruthy();
    expect(screen.getByText(/coupon can be used again/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Simulate successful payment' })).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
    expect((await h.db.database.col.orders.findOne({}))!.paymentStatus).toBe('pending'); // read-time correction only
  });

  it('after the scheduler runs, stock and coupon are released and the page still says Expired', async () => {
    const o = await createViaApi();
    localStorage.setItem('fena.email', 'alice@example.com');
    const view = h.mount(`/orders/${o.id}`);
    await screen.findByText('Awaiting payment', { selector: '.badge' });

    h.clock.advance(10 * MIN);
    await h.worker.worker.expireOrders();
    await waitFor(() => expect(badge(view.container)).toBe('Expired'));
    expect(await stock('prod_sofa')).toBe(5);
    const alice = (await h.db.database.col.customers.findOne({ _id: 'cus_gb_alice' }))!;
    expect(alice.discountCoupons.find((c) => c.code === 'WELCOME10')!.expired).toBe(false);
  });

  it('paying in the last moment on a stale page explains what happened instead of failing silently', async () => {
    const o = await createViaApi();
    localStorage.setItem('fena.email', 'alice@example.com');
    const user = userEvent.setup();
    // Background polling is effectively off here (60 s), so the ONLY thing that can correct the
    // page is the refresh after the rejected payment.
    const view = h.mount(`/orders/${o.id}`, { pollMs: 60_000 });
    const payButton = await screen.findByRole('button', { name: 'Simulate successful payment' });

    h.clock.advance(10 * MIN);
    await user.click(payButton); // the page had not noticed yet
    expect((await screen.findByRole('alert')).textContent).toContain('payment window has closed');
    await waitFor(() => expect(badge(view.container)).toBe('Expired'));
    expect(screen.queryByRole('button', { name: 'Simulate successful payment' })).toBeNull();
    expect(await h.db.database.col.payments.countDocuments()).toBe(0);
  });
});

describe('orders list', () => {
  it('lists orders with status and total, newest first, and loads more on demand', async () => {
    for (let i = 0; i < 23; i++) await post(h.api, order('alice@example.com', [['prod_mug', 1]]));
    localStorage.setItem('fena.email', 'alice@example.com');
    h.mount('/orders');

    await screen.findAllByRole('link', { name: /^FN-/ });
    expect(screen.getAllByRole('link', { name: /^FN-/ })).toHaveLength(20);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^FN-/ })).toHaveLength(23));
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(screen.getAllByText('Awaiting payment').length).toBe(23);
  });

  it('shows a friendly empty state', async () => {
    localStorage.setItem('fena.email', 'dana@example.com');
    h.mount('/orders');
    expect(await screen.findByText(/You have no orders yet/)).toBeTruthy();
  });

  it("someone else's order link looks like a missing order", async () => {
    const o = (await (
      await post(h.api, order('alice@example.com', [['prod_mug', 1]]))
    ).json()) as OrderDto;
    localStorage.setItem('fena.email', 'dana@example.com');
    h.mount(`/orders/${o.id}`);
    expect(await screen.findByText('This order was not found.')).toBeTruthy();
  });
});

import type { CustomerDoc, ProductDoc } from './types';
import type { Database } from './client';

/**
 * Seed data designed so that every business rule has a customer/product to demonstrate it (A40).
 * Prices are in minor units and exclude VAT.
 */
export const SEED_CUSTOMERS: CustomerDoc[] = [
  {
    _id: 'cus_gb_alice',
    name: 'Alice Smith',
    email: 'alice@example.com',
    deliveryCountry: 'GB',
    orderCurrency: 'GBP',
    completedOrdersCount: 3,
    abandonedOrdersCount: 1,
    discountCoupons: [
      { code: 'WELCOME10', expired: false, discountPercentage: 10, category: null },
      { code: 'FURN20', expired: false, discountPercentage: 20, category: 'furniture' },
      { code: 'OLD50', expired: true, discountPercentage: 50, category: null },
    ],
  },
  {
    _id: 'cus_ie_brian',
    name: 'Brian Murphy',
    email: 'brian@example.ie',
    deliveryCountry: 'IE',
    orderCurrency: 'EUR',
    completedOrdersCount: 0,
    abandonedOrdersCount: 0,
    discountCoupons: [
      { code: 'ELEC15', expired: false, discountPercentage: 15, category: 'electronics' },
      { code: 'SAVE5', expired: false, discountPercentage: 5, category: null },
    ],
  },
  {
    // Country and currency are independent (A6): GB delivery, EUR prices.
    _id: 'cus_gb_charlie',
    name: 'Charlie Brown',
    email: 'charlie@example.com',
    deliveryCountry: 'GB',
    orderCurrency: 'EUR',
    completedOrdersCount: 1,
    abandonedOrdersCount: 0,
    discountCoupons: [],
  },
  {
    _id: 'cus_gb_dana',
    name: 'Dana White',
    email: 'dana@example.com',
    deliveryCountry: 'GB',
    orderCurrency: 'GBP',
    completedOrdersCount: 0,
    abandonedOrdersCount: 2,
    discountCoupons: [
      { code: 'WELCOME10', expired: false, discountPercentage: 10, category: null },
    ],
  },
];

export const SEED_PRODUCTS: ProductDoc[] = [
  {
    _id: 'prod_sofa',
    name: 'Corner Sofa',
    shortDescription: 'Three-seat corner sofa, grey fabric',
    inStock: 5,
    allowSellingWhenOutOfStock: false,
    category: 'furniture',
    priceList: { gbpMinor: 89_900, eurMinor: 104_900 },
  },
  {
    _id: 'prod_desk',
    name: 'Standing Desk',
    shortDescription: 'Height-adjustable desk, oak top',
    inStock: 20,
    allowSellingWhenOutOfStock: false,
    category: 'furniture',
    priceList: { gbpMinor: 34_900, eurMinor: 39_900 },
  },
  {
    _id: 'prod_headphones',
    name: 'Wireless Headphones',
    shortDescription: 'Noise-cancelling over-ear headphones',
    inStock: 50,
    allowSellingWhenOutOfStock: false,
    category: 'electronics',
    priceList: { gbpMinor: 14_999, eurMinor: 17_499 },
  },
  {
    _id: 'prod_tv',
    name: '4K Television 55"',
    shortDescription: '55-inch 4K smart TV',
    inStock: 3,
    allowSellingWhenOutOfStock: false,
    category: 'electronics',
    priceList: { gbpMinor: 49_900, eurMinor: 57_900 },
  },
  {
    // Uncategorised: only a coupon with category null applies (A13).
    _id: 'prod_mug',
    name: 'Ceramic Mug',
    shortDescription: 'Hand-glazed 350 ml mug',
    inStock: 100,
    allowSellingWhenOutOfStock: false,
    category: null,
    priceList: { gbpMinor: 899, eurMinor: 1_049 },
  },
  {
    // No EUR price: cannot be ordered by EUR customers (A5).
    _id: 'prod_uk_adapter',
    name: 'UK Plug Adapter',
    shortDescription: 'Type G travel adapter (UK only pricing)',
    inStock: 10,
    allowSellingWhenOutOfStock: false,
    category: 'electronics',
    priceList: { gbpMinor: 1_299 },
  },
  {
    // Single unit: ideal for concurrency tests.
    _id: 'prod_limited_chair',
    name: 'Limited Edition Chair',
    shortDescription: 'Numbered designer chair, only one left',
    inStock: 1,
    allowSellingWhenOutOfStock: false,
    category: 'furniture',
    priceList: { gbpMinor: 19_900, eurMinor: 22_900 },
  },
  {
    // Out of stock and not sellable: ordering must fail with 409 (A19).
    _id: 'prod_vintage_lamp',
    name: 'Vintage Lamp',
    shortDescription: 'Sold out, not available for backorder',
    inStock: 0,
    allowSellingWhenOutOfStock: false,
    category: 'furniture',
    priceList: { gbpMinor: 7_500, eurMinor: 8_700 },
  },
  {
    // Out of stock but backorder allowed: stock may go negative (A18).
    _id: 'prod_preorder_console',
    name: 'Game Console (pre-order)',
    shortDescription: 'Ships when back in stock',
    inStock: 0,
    allowSellingWhenOutOfStock: true,
    category: 'electronics',
    priceList: { gbpMinor: 39_900, eurMinor: 45_900 },
  },
];

/** Resets the data of every collection and loads the seed data. Never run against production. */
export async function seedDatabase(
  database: Database,
): Promise<{ customers: number; products: number }> {
  const { col } = database;
  await Promise.all(Object.values(col).map((c) => c.deleteMany({})));
  await col.customers.insertMany(structuredClone(SEED_CUSTOMERS));
  await col.products.insertMany(structuredClone(SEED_PRODUCTS));
  return { customers: SEED_CUSTOMERS.length, products: SEED_PRODUCTS.length };
}

import type { FastifyInstance } from 'fastify';
import { PRICE_FIELD_BY_CURRENCY, listProductsQuerySchema, type ProductDto } from '@fena/shared';
import { productsRepository } from './products.repository';

export async function productsRoutes(app: FastifyInstance): Promise<void> {
  const repo = productsRepository(app.deps.database.col);

  /** Read-only catalogue. `?currency=GBP|EUR` adds the price in that currency (null if none). */
  app.get('/', async (req): Promise<ProductDto[]> => {
    const { currency } = listProductsQuerySchema.parse(req.query);
    const rows = await repo.list();
    return rows.map((p) => ({
      id: p._id,
      name: p.name,
      shortDescription: p.shortDescription,
      category: p.category,
      inStock: p.inStock,
      allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
      available: p.inStock > 0 || p.allowSellingWhenOutOfStock,
      priceList: p.priceList,
      ...(currency && { priceMinor: p.priceList[PRICE_FIELD_BY_CURRENCY[currency]] ?? null }),
    }));
  });
}

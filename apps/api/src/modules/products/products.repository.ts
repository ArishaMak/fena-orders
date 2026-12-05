import type { ClientSession } from 'mongodb';
import type { Collections, ProductDoc } from '@fena/core';

export function productsRepository(col: Collections) {
  return {
    list: (): Promise<ProductDoc[]> => col.products.find().sort({ name: 1 }).toArray(),

    findByIds: (ids: string[]): Promise<ProductDoc[]> =>
      col.products.find({ _id: { $in: ids } }).toArray(),

    /**
     * Atomic reservation: the condition and the decrement happen in ONE operation, so two
     * parallel orders can never both take the last unit (no read-then-write race, ADR-03).
     */
    async reserveStock(
      productId: string,
      quantity: number,
      session: ClientSession,
    ): Promise<boolean> {
      const res = await col.products.updateOne(
        {
          _id: productId,
          $or: [{ inStock: { $gte: quantity } }, { allowSellingWhenOutOfStock: true }],
        },
        { $inc: { inStock: -quantity } },
        { session },
      );
      return res.matchedCount === 1;
    },

    /** Gives reserved units back (refund / expiry). Symmetric to `reserveStock`, also for backorder. */
    async returnStock(productId: string, quantity: number, session: ClientSession): Promise<void> {
      await col.products.updateOne(
        { _id: productId },
        { $inc: { inStock: quantity } },
        { session },
      );
    },

    async currentStock(productId: string, session: ClientSession): Promise<number | null> {
      const p = await col.products.findOne(
        { _id: productId },
        { projection: { inStock: 1 }, session },
      );
      return p ? p.inStock : null;
    },
  };
}

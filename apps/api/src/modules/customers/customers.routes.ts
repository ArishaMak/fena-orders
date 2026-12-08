import type { FastifyInstance } from 'fastify';
import { orderAccessQuerySchema, type CustomerProfileDto } from '@fena/shared';
import { AppError } from '@fena/core';
import { customersRepository } from './customers.repository';

export async function customersRoutes(app: FastifyInstance): Promise<void> {
  const repo = customersRepository(app.deps.database.col);

  /**
   * Stand-in for "who am I" (A45). Real authentication is out of scope, so the UI identifies
   * the customer by email and asks the API for the facts it needs: currency, country, coupons.
   */
  app.get('/profile', async (req): Promise<CustomerProfileDto> => {
    const { email } = orderAccessQuerySchema.parse(req.query);
    const customer = await repo.findByEmail(email);
    if (!customer)
      throw new AppError('CUSTOMER_NOT_FOUND', 'No customer with this email address exists');
    return {
      name: customer.name,
      email: customer.email,
      deliveryCountry: customer.deliveryCountry,
      orderCurrency: customer.orderCurrency,
      coupons: customer.discountCoupons
        .filter((c) => !c.expired)
        .map((c) => ({
          code: c.code,
          discountPercentage: c.discountPercentage,
          category: c.category,
        })),
    };
  });
}

import { ObjectId } from 'mongodb';
import type { FastifyInstance } from 'fastify';
import {
  createOrderRequestSchema,
  listOrdersQuerySchema,
  orderAccessQuerySchema,
  orderIdParamsSchema,
  type OrderListDto,
} from '@fena/shared';
import { parseIdempotencyKey } from '../../common/idempotency';
import { toOrderDto } from './orders.dto';
import { createOrdersService } from './orders.service';

export async function ordersRoutes(app: FastifyInstance): Promise<void> {
  const service = createOrdersService(app.deps);
  const now = () => app.deps.clock.now();

  app.post('/', async (req, reply) => {
    const body = createOrderRequestSchema.parse(req.body);
    const key = parseIdempotencyKey(req.headers['idempotency-key']);
    const { order, replayed } = await service.createOrder(body, key);
    const dto = toOrderDto(order, now());
    if (replayed) {
      return reply.status(200).header('idempotent-replayed', 'true').send(dto);
    }
    return reply.status(201).header('location', `/orders/${dto.id}`).send(dto);
  });

  app.get('/', async (req): Promise<OrderListDto> => {
    const q = listOrdersQuerySchema.parse(req.query);
    const { orders, nextCursor } = await service.listOrders(q.email, q.limit, q.cursor);
    const t = now();
    return { items: orders.map((o) => toOrderDto(o, t)), nextCursor };
  });

  app.get('/:id', async (req) => {
    const { id } = orderIdParamsSchema.parse(req.params);
    const { email } = orderAccessQuerySchema.parse(req.query);
    const order = await service.getOrder(new ObjectId(id), email);
    return toOrderDto(order, now());
  });
}

import { ObjectId } from 'mongodb';
import type { FastifyInstance } from 'fastify';
import {
  createOrderRequestSchema,
  type EmailDto,
  type QuoteDto,
  listOrdersQuerySchema,
  orderAccessQuerySchema,
  orderIdParamsSchema,
  payOrderRequestSchema,
  refundOrderRequestSchema,
  type OrderListDto,
} from '@fena/shared';
import { parseIdempotencyKey } from '../../common/idempotency';
import { toOrderDto } from './orders.dto';
import { createOrdersService } from './orders.service';
import { createPaymentsService } from './payments.service';
import { createRefundsService } from './refunds.service';

export async function ordersRoutes(app: FastifyInstance): Promise<void> {
  const service = createOrdersService(app.deps);
  const payments = createPaymentsService(app.deps);
  const refunds = createRefundsService(app.deps);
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

  /** Price preview for the checkout screen: validates stock-independent rules, reserves nothing. */
  app.post('/quote', async (req): Promise<QuoteDto> => {
    return service.quote(createOrderRequestSchema.parse(req.body));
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

  /** Simulated mailbox of one order: lets the UI show the asynchronous confirmation email. */
  app.get('/:id/emails', async (req): Promise<EmailDto[]> => {
    const { id } = orderIdParamsSchema.parse(req.params);
    const { email } = orderAccessQuerySchema.parse(req.query);
    return service.listEmails(new ObjectId(id), email);
  });

  /** Simulated payment attempt. Repeating a successful payment is idempotent (A26). */
  app.post('/:id/pay', async (req, reply) => {
    const { id } = orderIdParamsSchema.parse(req.params);
    const body = payOrderRequestSchema.parse(req.body);
    const { order, replayed } = await payments.pay(new ObjectId(id), body.email, body.outcome);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return toOrderDto(order, now());
  });

  /** Full refund of a paid order (7.4). A second request answers 409 ALREADY_REFUNDED. */
  app.post('/:id/refund', async (req) => {
    const { id } = orderIdParamsSchema.parse(req.params);
    const body = refundOrderRequestSchema.parse(req.body);
    const order = await refunds.refund(new ObjectId(id), body.email);
    return toOrderDto(order, now());
  });
}

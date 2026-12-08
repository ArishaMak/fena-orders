import type {
  CreateOrderRequest,
  CustomerProfileDto,
  Currency,
  EmailDto,
  OrderDto,
  OrderListDto,
  ProductDto,
  QuoteDto,
} from '@fena/shared';

/** Error body of the API is always `{ code, message, details? }`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Query = Record<string, string | number | undefined>;

export interface ApiClient {
  getProfile(email: string): Promise<CustomerProfileDto>;
  listProducts(currency?: Currency): Promise<ProductDto[]>;
  quote(request: CreateOrderRequest): Promise<QuoteDto>;
  createOrder(request: CreateOrderRequest, idempotencyKey: string): Promise<OrderDto>;
  listOrders(email: string, cursor?: string, limit?: number): Promise<OrderListDto>;
  getOrder(id: string, email: string): Promise<OrderDto>;
  getOrderEmails(id: string, email: string): Promise<EmailDto[]>;
  payOrder(id: string, email: string, outcome: 'success' | 'fail'): Promise<OrderDto>;
  refundOrder(id: string, email: string): Promise<OrderDto>;
}

export function createApiClient(
  baseUrl: string,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): ApiClient {
  async function request<T>(
    method: 'GET' | 'POST',
    path: string,
    opts: { query?: Query; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.query ?? {}))
      if (v !== undefined) qs.set(k, String(v));
    const url = `${baseUrl}${path}${qs.size > 0 ? `?${qs}` : ''}`;

    let res: Response;
    try {
      res = await fetchImpl(url, {
        method,
        headers: {
          accept: 'application/json',
          ...(opts.body !== undefined && { 'content-type': 'application/json' }),
          ...opts.headers,
        },
        ...(opts.body !== undefined && { body: JSON.stringify(opts.body) }),
      });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server');
    }

    const text = await res.text();
    const json: unknown = text ? safeJson(text) : undefined;
    if (!res.ok) {
      const body = (json ?? {}) as { code?: string; message?: string; details?: unknown };
      throw new ApiError(
        res.status,
        body.code ?? 'HTTP_ERROR',
        body.message ?? res.statusText,
        body.details,
      );
    }
    return json as T;
  }

  return {
    getProfile: (email) => request('GET', '/customers/profile', { query: { email } }),
    listProducts: (currency) => request('GET', '/products', { query: { currency } }),
    quote: (body) => request('POST', '/orders/quote', { body }),
    createOrder: (body, key) =>
      request('POST', '/orders', { body, headers: { 'idempotency-key': key } }),
    listOrders: (email, cursor, limit = 20) =>
      request('GET', '/orders', { query: { email, cursor, limit } }),
    getOrder: (id, email) => request('GET', `/orders/${id}`, { query: { email } }),
    getOrderEmails: (id, email) => request('GET', `/orders/${id}/emails`, { query: { email } }),
    payOrder: (id, email, outcome) =>
      request('POST', `/orders/${id}/pay`, { body: { email, outcome } }),
    refundOrder: (id, email) => request('POST', `/orders/${id}/refund`, { body: { email } }),
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

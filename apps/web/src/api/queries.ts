import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { CreateOrderRequest, OrderDto } from '@fena/shared';
import { useApi, usePollMs } from './context';
import { useIdentity } from '../state/identity';
import type { CartLine } from '../state/cart';

export function useProfile() {
  const api = useApi();
  const { email } = useIdentity();
  return useQuery({
    queryKey: ['profile', email],
    queryFn: () => api.getProfile(email!),
    enabled: !!email,
    staleTime: 30_000,
  });
}

export function useProducts() {
  const api = useApi();
  const profile = useProfile();
  const currency = profile.data?.orderCurrency;
  return useQuery({
    queryKey: ['products', currency],
    queryFn: () => api.listProducts(currency),
    enabled: !!currency,
  });
}

const toRequest = (email: string, lines: CartLine[], couponCode?: string): CreateOrderRequest => ({
  email,
  items: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
  ...(couponCode && { couponCode }),
});

/** Server-side price preview: the same rules and numbers the order will get. Reserves nothing. */
export function useQuote(lines: CartLine[], couponCode?: string) {
  const api = useApi();
  const { email } = useIdentity();
  return useQuery({
    queryKey: ['quote', email, lines, couponCode ?? null],
    queryFn: () => api.quote(toRequest(email!, lines, couponCode)),
    enabled: !!email && lines.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useCreateOrder() {
  const api = useApi();
  const { email } = useIdentity();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      lines,
      couponCode,
      key,
    }: {
      lines: CartLine[];
      couponCode?: string;
      key: string;
    }) => api.createOrder(toRequest(email!, lines, couponCode), key),
    onSuccess: (order) => {
      qc.setQueryData(['order', email, order.id], order);
      // stock and coupons changed, the order list has a new row
      void qc.invalidateQueries({ queryKey: ['orders', email] });
      void qc.invalidateQueries({ queryKey: ['products'] });
      void qc.invalidateQueries({ queryKey: ['profile', email] });
    },
  });
}

export function useOrders() {
  const api = useApi();
  const pollMs = usePollMs();
  const { email } = useIdentity();
  return useInfiniteQuery({
    queryKey: ['orders', email],
    queryFn: ({ pageParam }) => api.listOrders(email!, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !!email,
    refetchInterval: pollMs * 3, // statuses change in the background (expiry)
  });
}

/** While an order can still be paid, keep checking: the server decides when it expires. */
export function useOrder(id: string) {
  const api = useApi();
  const pollMs = usePollMs();
  const { email } = useIdentity();
  return useQuery({
    queryKey: ['order', email, id],
    queryFn: () => api.getOrder(id, email!),
    enabled: !!email,
    refetchInterval: (q) => (q.state.data?.availableActions.includes('pay') ? pollMs : false),
  });
}

/**
 * The simulated mailbox. The email is sent by a background worker AFTER payment, so right after
 * paying the list is still empty: poll until the expected messages arrive (bounded).
 */
export function useOrderEmails(order: OrderDto | undefined) {
  const api = useApi();
  const pollMs = usePollMs();
  const { email } = useIdentity();
  const expected =
    order?.paymentStatus === 'paid' ? 1 : order?.paymentStatus === 'refunded' ? 2 : 0;
  return useQuery({
    queryKey: ['emails', email, order?.id],
    queryFn: () => api.getOrderEmails(order!.id, email!),
    enabled: !!email && !!order && expected > 0,
    refetchInterval: (q) =>
      (q.state.data?.length ?? 0) < expected && q.state.dataUpdateCount < 60 ? pollMs : false,
  });
}

function useOrderMutation(
  run: (id: string, email: string, arg: 'success' | 'fail' | undefined) => Promise<OrderDto>,
) {
  const { email } = useIdentity();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, outcome }: { id: string; outcome?: 'success' | 'fail' }) =>
      run(id, email!, outcome),
    onSuccess: (order) => {
      qc.setQueryData(['order', email, order.id], order);
      void qc.invalidateQueries({ queryKey: ['orders', email] });
      void qc.invalidateQueries({ queryKey: ['products'] });
      void qc.invalidateQueries({ queryKey: ['emails', email, order.id] });
    },
    // e.g. the window closed while the customer was looking at the page: show the truth
    onError: (_e, vars) => void qc.invalidateQueries({ queryKey: ['order', email, vars.id] }),
  });
}

export function usePayOrder() {
  const api = useApi();
  return useOrderMutation((id, email, outcome) => api.payOrder(id, email, outcome ?? 'success'));
}

export function useRefundOrder() {
  const api = useApi();
  return useOrderMutation((id, email) => api.refundOrder(id, email));
}

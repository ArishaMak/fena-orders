import { useState, type ComponentType, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { ApiError, type ApiClient } from './api/client';
import { ApiProvider } from './api/context';
import { CartProvider } from './state/cart';
import { IdentityProvider } from './state/identity';

interface Props {
  client: ApiClient;
  /** Re-check interval for screens waiting on background work. Short in tests. */
  pollMs?: number;
  /** Replaced by MemoryRouter in tests. */
  Router?: ComponentType<{ children?: ReactNode }>;
  children: ReactNode;
}

export function AppProviders({ client, pollMs = 3000, Router = BrowserRouter, children }: Props) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Business errors (4xx) are answers, not glitches: do not retry them. Retry only network trouble.
            retry: (count, err) => !(err instanceof ApiError && err.status !== 0) && count < 2,
            staleTime: 2000,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client} pollMs={pollMs}>
        <IdentityProvider>
          <CartProvider>
            <Router>{children}</Router>
          </CartProvider>
        </IdentityProvider>
      </ApiProvider>
    </QueryClientProvider>
  );
}

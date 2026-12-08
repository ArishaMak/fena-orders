import { createContext, useContext, type ReactNode } from 'react';
import type { ApiClient } from './client';

interface ApiContextValue {
  client: ApiClient;
  /** How often screens that wait for a background result (payment window, email) re-check. */
  pollMs: number;
}

const ApiContext = createContext<ApiContextValue | null>(null);

export function ApiProvider({
  client,
  pollMs,
  children,
}: ApiContextValue & { children: ReactNode }) {
  return <ApiContext.Provider value={{ client, pollMs }}>{children}</ApiContext.Provider>;
}

function useApiContext(): ApiContextValue {
  const ctx = useContext(ApiContext);
  if (!ctx) throw new Error('ApiProvider is missing');
  return ctx;
}

export const useApi = (): ApiClient => useApiContext().client;
export const usePollMs = (): number => useApiContext().pollMs;

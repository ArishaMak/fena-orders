import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../api/context';

const STORAGE_KEY = 'fena.email';

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

interface IdentityValue {
  /** Normalised email of the customer the UI acts for, or null when nobody is signed in. */
  email: string | null;
  /** Verifies that the customer exists, then remembers the email. Throws ApiError otherwise. */
  signIn(email: string): Promise<void>;
  signOut(): void;
}

const IdentityContext = createContext<IdentityValue | null>(null);

/**
 * Authentication is out of scope, so "identity" is just a verified email kept in localStorage.
 * It is sent with every request; the API checks ownership (A1, A3).
 */
export function IdentityProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState<string | null>(readStored);

  const signIn = useCallback(
    async (input: string) => {
      const profile = await api.getProfile(input.trim());
      queryClient.setQueryData(['profile', profile.email], profile);
      try {
        localStorage.setItem(STORAGE_KEY, profile.email);
      } catch {
        /* ignore */
      }
      setEmail(profile.email);
    },
    [api, queryClient],
  );

  const signOut = useCallback(() => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    queryClient.clear();
    setEmail(null);
  }, [queryClient]);

  const value = useMemo(() => ({ email, signIn, signOut }), [email, signIn, signOut]);
  return <IdentityContext.Provider value={value}>{children}</IdentityContext.Provider>;
}

export function useIdentity(): IdentityValue {
  const ctx = useContext(IdentityContext);
  if (!ctx) throw new Error('IdentityProvider is missing');
  return ctx;
}

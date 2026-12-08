import { render, type RenderResult } from '@testing-library/react';
import type { FastifyInstance } from 'fastify';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { FakeClock } from '@fena/core';
import { createApiClient } from '../../apps/web/src/api/client';
import { App } from '../../apps/web/src/App';
import { AppProviders } from '../../apps/web/src/providers';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { buildTestWorker } from '../helpers/testWorker';

export interface Harness {
  db: TestDatabase;
  api: FastifyInstance;
  clock: FakeClock;
  baseUrl: string;
  worker: ReturnType<typeof buildTestWorker>;
  /** Mounts the real React app against the real API. */
  mount(path?: string, options?: { pollMs?: number }): RenderResult;
  reset(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * The UI under test talks to a REAL Fastify server (listening on a random port) backed by a REAL
 * MongoDB replica set. Only the browser is simulated (jsdom). Time is a FakeClock set to "now",
 * so the countdown and the server agree, and the test can jump over the 10-minute window.
 */
export async function startHarness(): Promise<Harness> {
  const db = await startTestDatabase();
  const { app, clock } = await buildTestApp(db);
  clock.set(new Date());
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  const worker = buildTestWorker(db, clock);

  const mount = (path = '/', options: { pollMs?: number } = {}) => {
    const Router = ({ children }: { children?: ReactNode }) => (
      <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
    );
    return render(
      <AppProviders client={createApiClient(baseUrl)} pollMs={options.pollMs ?? 40} Router={Router}>
        <App />
      </AppProviders>,
    );
  };

  return {
    db,
    api: app,
    clock,
    baseUrl,
    worker,
    mount,
    reset: async () => {
      await db.reset();
      clock.set(new Date());
      localStorage.clear();
    },
    stop: async () => {
      await app.close();
      await db.stop();
    },
  };
}

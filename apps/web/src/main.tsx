import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { createApiClient } from './api/client';
import { AppProviders } from './providers';
import './styles.css';

// In development Vite proxies /api to the Fastify API (see vite.config.ts).
const client = createApiClient(import.meta.env.VITE_API_BASE ?? '/api');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProviders client={client}>
      <App />
    </AppProviders>
  </StrictMode>,
);

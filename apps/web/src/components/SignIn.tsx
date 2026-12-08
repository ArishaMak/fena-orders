import { useState, type SyntheticEvent } from 'react';
import { emailSchema } from '@fena/shared';
import { useIdentity } from '../state/identity';
import { ErrorMessage } from './ErrorMessage';

/** Seed customers, listed so a reviewer can try every country/currency combination in one click. */
const DEMO = [
  { email: 'alice@example.com', note: 'GB · GBP · coupons' },
  { email: 'brian@example.ie', note: 'IE · EUR · coupons' },
  { email: 'charlie@example.com', note: 'GB delivery · EUR prices' },
  { email: 'dana@example.com', note: 'GB · GBP' },
];

export function SignIn() {
  const { signIn } = useIdentity();
  const [value, setValue] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(email: string) {
    setError(null);
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setLocalError('Please enter a valid email address.');
      return;
    }
    setLocalError(null);
    setBusy(true);
    try {
      await signIn(parsed.data);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    void submit(value);
  }

  return (
    <section aria-labelledby="signin-title" className="card narrow">
      <h1 id="signin-title">Who is shopping?</h1>
      <p>Enter the email address of your customer account. There is no password in this demo.</p>
      <form onSubmit={onSubmit} noValidate>
        <label htmlFor="email">Email address</label>
        <input
          id="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="you@example.com"
        />
        <button type="submit" className="primary" disabled={busy}>
          Continue
        </button>
      </form>
      {localError && (
        <p className="error" role="alert">
          {localError}
        </p>
      )}
      <ErrorMessage error={error} />
      <h2 className="small">Demo customers (seed data)</h2>
      <ul className="demo">
        {DEMO.map((d) => (
          <li key={d.email}>
            <button
              type="button"
              className="chip"
              disabled={busy}
              onClick={() => void submit(d.email)}
            >
              {d.email}
            </button>
            <span className="hint"> {d.note}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

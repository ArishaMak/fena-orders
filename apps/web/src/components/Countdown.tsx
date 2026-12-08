import { useEffect, useRef } from 'react';
import { useNow } from '../hooks/useNow';

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Shows the time left to pay. It is only a display: the server decides when an order expires,
 * so when the countdown reaches zero we ask the server instead of changing anything ourselves.
 */
export function Countdown({ expiresAt, onElapsed }: { expiresAt: string; onElapsed: () => void }) {
  const now = useNow(1000);
  const remainingMs = new Date(expiresAt).getTime() - now;
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const fired = useRef(false);

  useEffect(() => {
    if (remainingMs <= 0 && !fired.current) {
      fired.current = true;
      onElapsed();
    }
    if (remainingMs > 0) fired.current = false;
  }, [remainingMs, onElapsed]);

  return (
    <p className="countdown" role="timer" aria-label="Time left to pay">
      Pay within{' '}
      <strong>
        {pad(Math.floor(seconds / 60))}:{pad(seconds % 60)}
      </strong>
      {seconds === 0 && ' (checking with the server…)'}
    </p>
  );
}

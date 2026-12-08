interface Props {
  busy: boolean;
  onPay: (outcome: 'success' | 'fail') => void;
}

/** The two simulated outcomes: there is no real payment provider (7.2). */
export function PayButtons({ busy, onPay }: Props) {
  return (
    <div className="actions" role="group" aria-label="Simulate payment">
      <button type="button" className="primary" disabled={busy} onClick={() => onPay('success')}>
        Simulate successful payment
      </button>
      <button type="button" disabled={busy} onClick={() => onPay('fail')}>
        Simulate failed payment
      </button>
    </div>
  );
}

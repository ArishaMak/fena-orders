import { errorMessage } from '../api/errors';

/** `role="alert"` so screen readers announce failures. */
export function ErrorMessage({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p className="error" role="alert">
      {errorMessage(error)}
    </p>
  );
}

import { useState } from 'preact/hooks';
import type { LoginResult } from '../types';

const MESSAGES: Record<Exclude<LoginResult, 'ok'>, string> = {
  failed: 'Sign-in failed',
  limited: 'Too many attempts, try again in a minute',
  error: 'Could not reach the server, try again',
};

export function Login({ onLogin }: { onLogin: (token: string) => Promise<LoginResult> }) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    const r = await onLogin(token);
    setBusy(false);
    if (r !== 'ok') { setError(MESSAGES[r]); setToken(''); }
  };

  return (
    <main class="login-wrap">
      <form class="card login" onSubmit={submit}>
        <h1>Usage stats</h1>
        <p class="muted small">Operator access. Enter the token from site config.</p>
        <label class="col gap6 strong small">
          Operator token
          <input type="password" autoComplete="off" value={token} onInput={(e) => setToken((e.currentTarget as HTMLInputElement).value)} />
        </label>
        {error && <div role="alert" class="error">{error}</div>}
        <button type="submit" class="primary" disabled={busy || !token}>Open dashboard</button>
        <p class="muted small">Sets a short-lived session cookie for this page only. Visitors never get cookies.</p>
      </form>
    </main>
  );
}

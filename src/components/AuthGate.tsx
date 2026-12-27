import { useEffect, useState, type ReactNode } from 'react';
import { checkAccess, setErpUser, signInWithGoogle, signOutUser, watchAuth, ALLOWED_DOMAIN } from '../lib/auth';
import { IN_ERP } from '../lib/erp';

type State =
  | { phase: 'loading' }
  | { phase: 'signedOut'; error?: string }
  | { phase: 'denied'; email: string; reason: 'domain' | 'allowlist' | 'error' }
  | { phase: 'ready' };

const DENIED_COPY: Record<'domain' | 'allowlist' | 'error', string> = {
  domain: `Only @${ALLOWED_DOMAIN} accounts can use this portal.`,
  allowlist: 'This account is not on the studio portal access list. Ask Abdul to add you.',
  error: 'Could not verify access. Check your connection and try again.',
};

export function AuthGate({ children }: { children: ReactNode }) {
  return IN_ERP ? <ErpAuthGate>{children}</ErpAuthGate> : <GoogleAuthGate>{children}</GoogleAuthGate>;
}

function GoogleAuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ phase: 'loading' });

  useEffect(
    () =>
      watchAuth(async (user) => {
        if (!user) return setState({ phase: 'signedOut' });
        const result = await checkAccess(user);
        if (result.ok) return setState({ phase: 'ready' });
        // Do not leave a rejected account holding a session.
        await signOutUser().catch(() => {});
        setState({ phase: 'denied', email: user.email || '', reason: result.reason });
      }),
    []
  );

  if (state.phase === 'ready') return <>{children}</>;

  if (state.phase === 'loading') {
    return (
      <Shell>
        <p className="text-sm text-neutral-500">Checking access…</p>
      </Shell>
    );
  }

  const denied = state.phase === 'denied' ? state : null;
  return (
    <Shell>
      {denied && (
        <div className="mb-6 rounded-md bg-red-50 px-4 py-3 text-left">
          <p className="text-sm font-medium text-red-800">{denied.email}</p>
          <p className="mt-1 text-sm text-red-700">{DENIED_COPY[denied.reason]}</p>
        </div>
      )}
      <button
        onClick={() =>
          signInWithGoogle().catch((e) =>
            setState({ phase: 'signedOut', error: e?.message || 'Sign-in failed' })
          )
        }
        className="w-full rounded-md bg-neutral-900 px-4 py-3 text-sm font-medium text-white hover:bg-neutral-800"
      >
        Sign in with Google
      </button>
      {state.phase === 'signedOut' && state.error && (
        <p className="mt-3 text-sm text-red-600">{state.error}</p>
      )}
      <p className="mt-6 text-xs text-neutral-400">
        Eastern Mills accounts only
      </p>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-sm rounded-lg border border-neutral-200 bg-white p-8 text-center">
        <h1 className="mb-8 text-lg font-semibold tracking-wide text-neutral-900">EASTERN STUDIO</h1>
        {children}
      </div>
    </div>
  );
}

/** Inside the ERP: the ERP's own sign-in, and the ERP's word on whether this login works in the studio. */
function ErpAuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'loading' | 'ready' | 'signedOut' | 'closed' | 'error'>('loading');
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    void import('../lib/erpSession').then(async ({ erpGate, onErpSignOut }) => {
      const g = await erpGate();
      if (!live) return;
      setErpUser(g.ok ? g.user : null);
      setState(g.ok ? 'ready' : g.reason);
      if (g.ok) void onErpSignOut(() => window.location.assign('/'));
    }).catch(() => { if (live) setState('error'); });
    return () => { live = false; };
  }, [turn]);

  if (state === 'ready') return <>{children}</>;
  if (state === 'loading') return <Shell><p className="text-sm text-neutral-500">Checking access…</p></Shell>;
  const words = { signedOut: 'Sign in to the ERP first, then open the product library again.', closed: 'The photo studio is not on your login. Ask the owner or Azad for it.',
    error: 'Could not reach the ERP. Check the connection and try again.' }[state];
  const cls = 'block w-full rounded-md px-4 py-3 text-sm font-medium ';
  return (
    <Shell>
      <p className="mb-6 text-sm text-neutral-700" role="alert">{words}</p>
      {state === 'error' && (
        <button type="button" onClick={() => { setState('loading'); setTurn((n) => n + 1); }} className={cls + 'mb-3 bg-neutral-900 text-white hover:bg-neutral-800'}>Try again</button>
      )}
      <a href="/" className={cls + (state === 'error' ? 'border border-neutral-300 hover:bg-neutral-50' : 'bg-neutral-900 text-white hover:bg-neutral-800')}>
        {state === 'signedOut' ? 'Sign in to the ERP' : 'Back to the ERP'}
      </a>
    </Shell>
  );
}

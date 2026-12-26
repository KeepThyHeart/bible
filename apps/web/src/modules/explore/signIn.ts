import { useEffect, useState } from 'preact/hooks';
import { isEnabled } from '../../utils/featureFlags';

export interface SignInOffer {
  /** Sign-in can be offered: the accounts feature is on, the browser can hold it, and the user is signed out. */
  available: boolean;
  signedIn: boolean;
  /** Opens the sign-up dialog; undefined when it cannot. */
  open?: () => void;
}

/**
 * Whether to show "Sign in to keep this badge" (spec section 10). Everything works signed out; show the
 * line only when `available`. Same account probing as the Practice tab.
 */
export function useSignInOffer(): SignInOffer {
  const [mod, setMod] = useState<null | typeof import('../accounts/instance')>(null);
  const [acc, setAcc] = useState<null | typeof import('../accounts/accountStore')>(null);
  const on = isEnabled('accounts');
  useEffect(() => {
    if (!on) return;
    let live = true;
    void Promise.all([import('../accounts/instance'), import('../accounts/accountStore')]).then(([m, a]) => {
      if (live) { setMod(m); setAcc(a); }
    }).catch(() => {});
    return () => { live = false; };
  }, [on]);
  const [, bump] = useState(0);
  useEffect(() => (mod ? mod.accountStore.subscribe(() => bump((n) => n + 1)) : undefined), [mod]);
  if (!on || !mod || !acc) return { available: false, signedIn: on };
  const signedIn = acc.isSignedIn(mod.accountStore.getSnapshot().status);
  const opfs = typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function';
  return { available: !signedIn && opfs, signedIn, ...(opfs ? { open: () => mod.accountStore.openDialog('signUp') } : {}) };
}

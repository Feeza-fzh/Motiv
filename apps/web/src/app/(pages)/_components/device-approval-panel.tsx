'use client';

import { useEffect, useRef, useState } from 'react';
import { postAuthJson } from './auth-api';
import { MotivLogo } from './auth-shell';

type Status = 'idle' | 'connecting' | 'connected' | 'error';

export function DeviceApprovalPanel({ initialCode }: { readonly initialCode: string }) {
  const [status, setStatus] = useState<Status>(initialCode ? 'connecting' : 'idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const attemptedRef = useRef(false);

  useEffect(() => {
    if (!initialCode || attemptedRef.current) {
      return;
    }
    attemptedRef.current = true;

    void postAuthJson<{ status: 'APPROVED' | 'DENIED' }>('/api/v1/auth/device/approve', {
      userCode: initialCode,
      action: 'approve',
    }).then((res) => {
      if (!res.ok) {
        setErrorMsg(res.error.message);
        setStatus('error');
        return;
      }
      setStatus('connected');
    });
  }, [initialCode]);

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <MotivLogo />

        {status === 'connecting' ? (
          <p className="auth-subtitle">Connecting Motiv in Figma...</p>
        ) : null}

        {status === 'connected' ? (
          <p className="auth-success">
            Motiv is connected. You may close this tab and return to Figma.
          </p>
        ) : null}

        {status === 'error' ? (
          <p className="auth-error">
            {errorMsg ?? 'Sign-in link expired.'} Return to Figma and click Log in again.
          </p>
        ) : null}

        {status === 'idle' ? (
          <p className="auth-subtitle">
            Your account is ready. Return to Figma and click Log in to connect Motiv.
          </p>
        ) : null}
      </section>
    </main>
  );
}

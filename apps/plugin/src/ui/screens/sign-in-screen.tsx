// sign-in-screen.tsx – browser sign-in flow with a Log in button (AUTH-2, N-16).
// PRD 7.6: handles UPGRADE_REQUIRED (426), RATE_LIMITED (429), and offline state.
// UI-1, A-10: fills 100vh, uses only token CSS classes from plugin.css.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DevicePollResponse, DeviceStartResponse } from '@ddl/shared';
import { apiPost, formatApiError } from '../api/client.js';
import { ErrorBanner } from '../components/error-banner.js';
import { Spinner } from '../components/spinner.js';
import { BrandMarkIcon } from '../components/ui-icons.js';
import { useAuth } from '../hooks/use-auth.js';
import { sendToMain } from '../plugin-bridge.js';

type Phase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'waiting' }
  | { kind: 'expired'; reason: string }
  | { kind: 'error'; message: string };

const MIN_POLL_INTERVAL_MS = 2000; // N-16: never poll faster than every 2 seconds.

export function SignInScreen() {
  const { signIn, sessionNotice, clearSessionNotice } = useAuth();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const flowVersionRef = useRef(0);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const openInBrowser = useCallback((url: string) => {
    // A-01, A-02: send open:external to main thread and also call window.open from the UI iframe
    // for both http:// and https:// URLs so sign-in opens reliably in Figma Desktop.
    sendToMain({ type: 'open:external', url });
    if (/^https?:\/\//.test(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }, []);

  const startLoginFlow = useCallback(async () => {
    flowVersionRef.current += 1;
    const flowVersion = flowVersionRef.current;
    stopPolling();
    clearSessionNotice();
    setPhase({ kind: 'starting' });

    const startRes = await apiPost<DeviceStartResponse>('/api/v1/auth/device', {}, null);
    if (flowVersion !== flowVersionRef.current) {
      return;
    }
    if (!startRes.ok) {
      setPhase({
        kind: 'error',
        message: startRes.offline
          ? 'You are offline. Connect to the internet to sign in.'
          : formatApiError(startRes),
      });
      return;
    }

    const code = startRes.data;
    const expiresAt = Date.now() + code.expiresIn * 1000;
    const intervalMs = Math.max(code.interval * 1000, MIN_POLL_INTERVAL_MS);
    setPhase({ kind: 'waiting' });
    openInBrowser(code.verifyUrl);

    pollTimerRef.current = setInterval(() => {
      if (flowVersion !== flowVersionRef.current) {
        stopPolling();
        return;
      }
      if (Date.now() >= expiresAt) {
        stopPolling();
        setPhase({ kind: 'expired', reason: 'Sign-in timed out. Tap Log in to try again.' });
        return;
      }

      void apiPost<DevicePollResponse>(
        '/api/v1/auth/device/poll',
        { deviceCode: code.deviceCode },
        null,
      ).then((pollRes) => {
        if (flowVersion !== flowVersionRef.current) {
          return;
        }
        if (!pollRes.ok) {
          if (pollRes.status === 401) {
            stopPolling();
            setPhase({
              kind: 'expired',
              reason: 'Sign-in expired or was cancelled. Tap Log in to try again.',
            });
          } else if (pollRes.code === 'UPGRADE_REQUIRED') {
            stopPolling();
            setPhase({ kind: 'error', message: formatApiError(pollRes) });
          }
          return;
        }

        if (pollRes.data.status === 'APPROVED') {
          stopPolling();
          signIn(pollRes.data.token, pollRes.data.user.id);
        }
      });
    }, intervalMs);
  }, [clearSessionNotice, openInBrowser, signIn, stopPolling]);

  useEffect(() => {
    return () => {
      flowVersionRef.current += 1;
      stopPolling();
    };
  }, [stopPolling]);

  if (phase.kind === 'idle') {
    return (
      <main className="plugin-shell">
        <div className="plugin-centered">
          <div className="plugin-signin-box">
            <span className="plugin-logo-mark">
              <BrandMarkIcon size={40} />
            </span>
            <h1 className="plugin-title">Sign in to Motiv</h1>
            {sessionNotice !== null && <ErrorBanner message={sessionNotice} />}
            <button
              type="button"
              className="plugin-btn-primary plugin-full-width"
              onClick={() => void startLoginFlow()}
            >
              Log in
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (phase.kind === 'starting') {
    return (
      <main className="plugin-shell">
        <div className="plugin-centered">
          <Spinner label="Opening web sign-in..." />
        </div>
      </main>
    );
  }

  if (phase.kind === 'error') {
    return (
      <main className="plugin-shell">
        <div className="plugin-centered">
          <div className="plugin-signin-box">
            <span className="plugin-logo-mark">
              <BrandMarkIcon size={40} />
            </span>
            <ErrorBanner message={phase.message} />
            <button
              type="button"
              className="plugin-btn-primary plugin-full-width"
              onClick={() => void startLoginFlow()}
            >
              Log in
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (phase.kind === 'expired') {
    return (
      <main className="plugin-shell">
        <div className="plugin-centered">
          <div className="plugin-signin-box">
            <span className="plugin-logo-mark">
              <BrandMarkIcon size={40} />
            </span>
            <h1 className="plugin-title">Sign-in timed out</h1>
            <p className="plugin-subtitle">{phase.reason}</p>
            <button
              type="button"
              className="plugin-btn-primary plugin-full-width"
              onClick={() => void startLoginFlow()}
            >
              Log in
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="plugin-shell">
      <div className="plugin-centered">
        <p className="plugin-subtitle">Waiting for browser sign-in...</p>
      </div>
    </main>
  );
}

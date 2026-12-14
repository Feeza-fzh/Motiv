// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/App.js';
import {
  apiDelete,
  apiGet,
  apiPost,
  formatApiError,
  setUnauthorizedHandler,
} from '../src/ui/api/client.js';
import { usePluginMessage } from '../src/ui/hooks/use-plugin-message.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type Mounted = {
  container: HTMLDivElement;
  unmount: () => Promise<void>;
};

async function renderNode(node: ReactNode): Promise<Mounted> {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | null = null;
  await act(async () => {
    root = createRoot(container);
    root.render(node);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    },
  };
}

function dispatchMainMessage(pluginMessage: unknown): void {
  window.dispatchEvent(new MessageEvent('message', { data: { pluginMessage } }));
}

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
}

describe('plugin UI bridge, API client, and file-first workflow (A-01, AUTH-2, AUTH-3, BIL-1, FIG-6, UI-1, N-15, N-16, T-08)', () => {
  let cleanups: Array<() => Promise<void>> = [];

  beforeEach(() => {
    cleanups = [];
    vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
  });

  afterEach(async () => {
    for (const fn of cleanups) {
      await fn();
    }
    setUnauthorizedHandler(null);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('A-01, N-20, T-08: usePluginMessage drops invalid pluginMessage payloads and forwards valid ones', async () => {
    const received: unknown[] = [];

    function Harness() {
      usePluginMessage('file:info', (msg) => received.push(msg));
      return null;
    }

    const mounted = await renderNode(<Harness />);
    cleanups.push(mounted.unmount);

    await act(async () => {
      dispatchMainMessage(null);
      dispatchMainMessage({ type: 'unknown:msg' });
      dispatchMainMessage({ type: 'file:info', fileKey: 'fk-1', fileName: 'Design' });
    });

    expect(received).toEqual([{ type: 'file:info', fileKey: 'fk-1', fileName: 'Design' }]);
  });

  it('PRD 7.6, T-08: apiGet retries up to 3 times on failure; apiPost never retries writes; handles 204, 401, 426, 429', async () => {
    let getCalls = 0;
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/retry-ok')) {
        getCalls += 1;
        if (getCalls < 3) {
          throw new Error('network');
        }
        return jsonRes({ ok: true });
      }
      if (u.endsWith('/write-fail')) {
        expect(init?.method).toBe('POST');
        throw new Error('network');
      }
      if (u.endsWith('/del-204')) {
        return new Response(null, { status: 204 });
      }
      if (u.endsWith('/old-plugin')) {
        return jsonRes({ error: { code: 'UPGRADE_REQUIRED', message: 'Old plugin' } }, 426);
      }
      if (u.endsWith('/limited')) {
        return jsonRes({ error: { code: 'RATE_LIMITED', message: 'Slow down' } }, 429, {
          'Retry-After': '15',
        });
      }
      return jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Expired' } }, 401);
    });
    vi.stubGlobal('fetch', fetchMock);

    const getRes = await apiGet<{ ok: boolean }>('/retry-ok', 'tok');
    expect(getRes).toEqual({ ok: true, data: { ok: true } });
    expect(getCalls).toBe(3);

    const callsBeforeWrite = fetchMock.mock.calls.length;
    const postRes = await apiPost('/write-fail', { a: 1 }, 'tok');
    expect(postRes.ok).toBe(false);
    if (!postRes.ok) {
      expect(postRes.offline).toBe(true);
      expect(formatApiError(postRes)).toBe('You are offline');
    }
    expect(fetchMock.mock.calls.length - callsBeforeWrite).toBe(1);

    const delRes = await apiDelete<void>('/del-204', 'tok');
    expect(delRes.ok).toBe(true);

    const upgradeRes = await apiGet('/old-plugin', 'tok');
    expect(upgradeRes.ok).toBe(false);
    if (!upgradeRes.ok) {
      expect(formatApiError(upgradeRes)).toBe('Please reopen the plugin');
    }

    const rateRes = await apiPost('/limited', {}, 'tok');
    expect(rateRes.ok).toBe(false);
    if (!rateRes.ok) {
      expect(formatApiError(rateRes)).toContain('15s');
    }

    expect(
      formatApiError({
        ok: false,
        status: 500,
        code: 'INTERNAL',
        message: 'Unexpected error',
        requestId: '509eee9d-b15c-4ff3-a07b-92b53335c444',
        offline: false,
      }),
    ).toBe('Something went wrong.');

    const onUnauth = vi.fn();
    setUnauthorizedHandler(onUnauth);
    await apiGet('/unauth', 'tok');
    expect(onUnauth).toHaveBeenCalledTimes(1);
  });

  it('AUTH-2, N-16: SignInScreen opens web auth page, polls >= 2s, and lands directly on the open Figma file log', async () => {
    vi.useFakeTimers();
    let pollCount = 0;
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith('/api/v1/auth/device')) {
          return jsonRes(
            {
              deviceCode: 'dev-secret-code',
              userCode: 'ABCD2345',
              verifyUrl: 'https://usemotiv.vercel.app/device?code=ABCD2345',
              expiresIn: 600,
              interval: 1, // Even if response suggests 1s, UI clamps to >= 2s (N-16).
            },
            201,
          );
        }
        if (u.endsWith('/api/v1/auth/device/poll')) {
          pollCount += 1;
          if (pollCount === 1) {
            return jsonRes({ status: 'PENDING' });
          }
          return jsonRes({
            status: 'APPROVED',
            token: 'session-tok-1',
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
            user: {
              id: 'user-1',
              email: 'a@example.com',
              plan: 'FREE',
              emailVerified: false,
            },
          });
        }
        if (u.includes('/api/v1/projects?fileKey=')) {
          return jsonRes({ items: [] });
        }
        return jsonRes({}, 404);
      }),
    );

    const mounted = await renderNode(<App />);
    cleanups.push(mounted.unmount);

    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'ddl:currentUserId', value: null });
      dispatchMainMessage({
        type: 'file:info',
        fileKey: 'file-checkout',
        fileName: 'Checkout v4',
      });
    });

    expect(mounted.container.textContent).toContain('Sign in to Motiv');
    expect(mounted.container.textContent).not.toContain('Design Decision Log');
    expect(
      mounted.container.querySelector('.plugin-logo-mark svg[viewBox="16 11 76 76"]'),
    ).toBeTruthy();
    expect(mounted.container.querySelector('.plugin-logo-mark svg rect')).toBeNull();
    const loginBtn = buttonByText(mounted.container, 'Log in');
    expect(loginBtn).toBeTruthy();
    await act(async () => {
      loginBtn?.click();
    });

    expect(window.parent.postMessage).toHaveBeenCalledWith(
      {
        pluginMessage: {
          type: 'open:external',
          url: 'https://usemotiv.vercel.app/device?code=ABCD2345',
        },
      },
      '*',
    );
    expect(openSpy).toHaveBeenCalledWith(
      'https://usemotiv.vercel.app/device?code=ABCD2345',
      '_blank',
      'noopener,noreferrer',
    );
    openSpy.mockRestore();
    expect(mounted.container.textContent).toContain('Waiting for browser sign-in...');
    expect(mounted.container.textContent).not.toContain('ABCD2345');

    // At 1500ms, no poll must have fired yet (N-16: >= 2s).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(pollCount).toBe(0);

    // At 2000ms -> PENDING; at 4000ms -> APPROVED -> empty Figma file lands on dedicated first-decision screen.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(pollCount).toBe(2);
    expect(mounted.container.textContent).toContain('Checkout v4');
    expect(mounted.container.textContent).toContain('Document your first decision');
    expect(buttonByText(mounted.container, 'Record first decision')).toBeTruthy();
    expect(mounted.container.querySelector('[aria-label="Search decisions"]')).toBeNull();
    expect(mounted.container.textContent).not.toContain('+ New Project');
    expect(mounted.container.querySelector('header input')).toBeNull();
  });

  it('FIG-6, BIL-1, N-15, UI-1: read-only file name refreshes on Figma rename, scope filtering works, lazy workspace handles PLAN_LIMIT, resize & sign out work', async () => {
    let projectLookupCalls = 0;
    const seenUrls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        const method = init?.method ?? 'GET';
        seenUrls.push(`${method} ${u}`);

        if (u.includes('/api/v1/billing/plan') && method === 'GET') {
          return jsonRes({
            plan: 'FREE',
            limits: { projects: 2, decisions: 50 },
            usage: { projects: 0, decisions: 0 },
            canCreateProject: true,
            canCreateDecision: true,
            emailVerified: true,
          });
        }
        if (u.includes('/api/v1/projects?fileKey=') && method === 'GET') {
          projectLookupCalls += 1;
          return jsonRes({ items: [] });
        }
        if (u.endsWith('/api/v1/projects') && method === 'POST') {
          return jsonRes(
            {
              error: {
                code: 'PLAN_LIMIT',
                message: 'Free plan project limit reached',
              },
            },
            402,
          );
        }
        if (u.endsWith('/api/v1/auth/logout')) {
          return jsonRes({ ok: true });
        }
        return jsonRes({}, 404);
      }),
    );

    const mounted = await renderNode(<App />);
    cleanups.push(mounted.unmount);

    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'ddl:currentUserId', value: 'user-1' });
    });
    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'token:user-1', value: 'tok-abc' });
    });
    await act(async () => {
      dispatchMainMessage({
        type: 'file:info',
        fileKey: 'open-file-key',
        fileName: 'Design Foundations',
      });
    });

    // Read-only file name displayed in header with no editable input or rename button.
    const heading = mounted.container.querySelector('header h1');
    expect(heading?.textContent).toBe('Design Foundations');
    expect(mounted.container.querySelector('header input')).toBeNull();
    expect(buttonByText(mounted.container, 'Rename')).toBeUndefined();
    expect(projectLookupCalls).toBe(1);

    // Renaming the document in Figma updates the displayed name immediately without re-querying backend.
    await act(async () => {
      dispatchMainMessage({
        type: 'file:info',
        fileKey: 'open-file-key',
        fileName: 'Design Foundations v2',
      });
    });
    expect(mounted.container.querySelector('header h1')?.textContent).toBe('Design Foundations v2');
    expect(projectLookupCalls).toBe(1);

    // Window focus requests fresh file:info from main thread (zero polling).
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      { pluginMessage: { type: 'file:info' } },
      '*',
    );

    // Selecting a frame on the canvas while on the first-decision screen must NOT appear on this screen.
    await act(async () => {
      dispatchMainMessage({
        type: 'selection:changed',
        nodes: [
          {
            nodeId: '42:1',
            nodeName: 'Hero Banner',
            nodeType: 'FRAME',
            pageId: '0:1',
            pageName: 'Home',
          },
        ],
      });
    });
    expect(mounted.container.textContent).not.toContain('Hero Banner');

    // UI-1: manual drag resize handle clamps width within 320..560px.
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 });
    const resizeHandle = mounted.container.querySelector(
      '[aria-label="Resize plugin width"]',
    ) as HTMLDivElement | null;
    expect(resizeHandle).not.toBeNull();
    await act(async () => {
      resizeHandle?.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 400 }),
      );
      resizeHandle?.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 460 }),
      );
      resizeHandle?.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 100 }),
      );
      resizeHandle?.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 900 }),
      );
      resizeHandle?.dispatchEvent(
        new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 900 }),
      );
    });
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      { pluginMessage: { type: 'ui:resize', width: 460 } },
      '*',
    );
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      { pluginMessage: { type: 'ui:resize', width: 320 } },
      '*',
    );
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      { pluginMessage: { type: 'ui:resize', width: 560 } },
      '*',
    );

    // BIL-1: Saving first decision lazily creates file workspace and surfaces plain PLAN_LIMIT (402).
    await act(async () => {
      buttonByText(mounted.container, 'Record first decision')?.click();
    });
    await act(async () => {
      dispatchMainMessage({
        type: 'storage:value',
        key: 'draft:user-1:open-file-key',
        value: null,
      });
    });
    // Selected frame is auto-prepopulated in create form.
    expect(mounted.container.textContent).toContain('Hero Banner (FRAME)');

    const titleInput = mounted.container.querySelector('#decision-title') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Decision in 3rd Figma file');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      buttonByText(mounted.container, 'Save decision')?.click();
    });
    expect(mounted.container.textContent).toContain('Free plan project limit reached');
    expect(mounted.container.textContent?.toLowerCase()).not.toContain('upgrade');

    // Back to log and sign out (N-15, AUTH-3).
    await act(async () => {
      buttonByText(mounted.container, 'Cancel')?.click();
    });
    const signOutBtn = buttonByText(mounted.container, 'Sign out');
    expect(signOutBtn?.className).toContain('plugin-btn-secondary');
    await act(async () => {
      signOutBtn?.click();
    });
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      { pluginMessage: { type: 'storage:set', key: 'token:user-1', value: null } },
      '*',
    );
    expect(seenUrls.some((u) => u.endsWith('/api/v1/auth/logout'))).toBe(true);
  });

  it('AUTH-2, AUTH-3, N-15: handles offline startup without clearing token, auto-restores on online, handles offline sign-in, and prompts sign-in on expired/revoked token', async () => {
    // 1) Offline sign-in attempt shows clear connectivity error (never redirects to registration).
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );

    const offlineSignIn = await renderNode(<App />);
    cleanups.push(offlineSignIn.unmount);

    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'ddl:currentUserId', value: null });
    });
    await act(async () => {
      buttonByText(offlineSignIn.container, 'Log in')?.click();
    });
    expect(offlineSignIn.container.textContent).toContain(
      'You are offline. Connect to the internet to sign in.',
    );
    await offlineSignIn.unmount();
    cleanups.pop();

    // 2) Existing user reopens plugin while offline -> preserves token & auto-restores when online returns.
    let online = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (!online) {
          throw new Error('offline');
        }
        if (u.includes('/api/v1/billing/plan')) {
          return jsonRes({
            plan: 'FREE',
            limits: { projects: 2, decisions: 50 },
            usage: { projects: 0, decisions: 0 },
            canCreateProject: true,
            canCreateDecision: true,
            emailVerified: true,
          });
        }
        if (u.includes('/api/v1/projects?fileKey=')) {
          return jsonRes({ items: [] });
        }
        return jsonRes({}, 404);
      }),
    );

    const postMsgSpy = vi.mocked(window.parent.postMessage);
    postMsgSpy.mockClear();

    const offlineRestore = await renderNode(<App />);
    cleanups.push(offlineRestore.unmount);

    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'ddl:currentUserId', value: 'user-1' });
      dispatchMainMessage({ type: 'file:info', fileKey: 'fk-1', fileName: 'Checkout File' });
    });
    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'token:user-1', value: 'valid-tok' });
    });

    expect(offlineRestore.container.textContent).toContain(
      'You are offline. Connect to the internet to restore your session.',
    );
    // Must NOT clear stored token while offline.
    expect(postMsgSpy).not.toHaveBeenCalledWith(
      { pluginMessage: { type: 'storage:set', key: 'token:user-1', value: null } },
      '*',
    );

    // Connectivity returns -> 'online' event auto-restores authenticated state & loads first-decision screen for empty file.
    online = true;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(offlineRestore.container.textContent).toContain('Checkout File');
    expect(offlineRestore.container.textContent).toContain('Document your first decision');
    expect(buttonByText(offlineRestore.container, 'Record first decision')).toBeTruthy();
    await offlineRestore.unmount();
    cleanups.pop();

    // 3) Expired/revoked stored session (401 on startup) clears invalid token and prompts Sign In.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, 401),
      ),
    );
    postMsgSpy.mockClear();

    const expiredSession = await renderNode(<App />);
    cleanups.push(expiredSession.unmount);

    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'ddl:currentUserId', value: 'user-1' });
    });
    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'token:user-1', value: 'expired-tok' });
    });

    expect(expiredSession.container.textContent).toContain(
      'Your session expired. Please sign in again.',
    );
    expect(buttonByText(expiredSession.container, 'Log in')).toBeTruthy();
    expect(postMsgSpy).toHaveBeenCalledWith(
      { pluginMessage: { type: 'storage:set', key: 'token:user-1', value: null } },
      '*',
    );
  });

  it('LOG-1, FIG-6: returning users with existing decisions skip first-decision screen, switching files re-evaluates, and check errors recover', async () => {
    vi.useFakeTimers();
    let failFileB = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes('/api/v1/billing/plan')) {
          return jsonRes({
            plan: 'FREE',
            limits: { projects: 2, decisions: 50 },
            usage: { projects: 1, decisions: 2 },
            canCreateProject: true,
            canCreateDecision: true,
            emailVerified: true,
          });
        }
        if (u.includes('/api/v1/projects?fileKey=file-a')) {
          return jsonRes({
            items: [
              {
                id: 'ws-a',
                name: 'Marketing Site',
                description: null,
                type: 'OTHER',
                figmaFileKey: 'file-a',
                figmaFileName: 'Marketing Site',
                decisionCount: 2,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
          });
        }
        if (u.includes('/api/v1/projects/ws-a/decisions')) {
          const parsedUrl = new URL(u, 'http://localhost');
          if (parsedUrl.searchParams.get('scope') === 'frame') {
            return jsonRes({ items: [], totalCount: 0, nextCursor: null });
          }
          return jsonRes({
            items: [
              {
                id: 'dec-existing',
                projectId: 'ws-a',
                title: 'Use flat hairline borders',
                context: null,
                decisionMade: null,
                rationale: null,
                alternatives: null,
                rejectionReason: null,
                evidence: null,
                evidenceLinks: [],
                constraints: null,
                status: 'ACCEPTED',
                decidedAt: new Date().toISOString(),
                replacedById: null,
                links: [
                  {
                    id: 'lnk-existing',
                    decisionId: 'dec-existing',
                    fileKey: 'file-a',
                    pageId: '0:1',
                    nodeId: '1:1',
                    nodeName: 'Pricing Card',
                    nodeType: 'FRAME',
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                  },
                ],
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
            totalCount: 1,
            nextCursor: null,
          });
        }
        if (u.includes('/api/v1/projects?fileKey=file-b')) {
          if (failFileB) {
            return jsonRes({ error: { code: 'INTERNAL', message: 'Temporary error' } }, 500);
          }
          return jsonRes({ items: [] });
        }
        return jsonRes({}, 404);
      }),
    );

    const mounted = await renderNode(<App />);
    cleanups.push(mounted.unmount);

    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'ddl:currentUserId', value: 'user-1' });
    });
    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'token:user-1', value: 'tok-abc' });
    });
    await act(async () => {
      dispatchMainMessage({
        type: 'file:info',
        fileKey: 'file-a',
        fileName: 'Marketing Site',
      });
    });

    // Returning user on File A (>= 1 decisions) goes straight to the decisions dashboard with frame names shown.
    expect(mounted.container.textContent).toContain('Marketing Site');
    expect(mounted.container.textContent).toContain('Use flat hairline borders');
    expect(mounted.container.textContent).not.toContain('Pricing Card');
    expect(mounted.container.querySelector('.plugin-frame-pill')).toBeNull();
    expect(mounted.container.textContent).not.toContain('Whole file');
    expect(mounted.container.querySelector('[aria-label="Search decisions"]')).not.toBeNull();
    expect(mounted.container.textContent).not.toContain('Document your first decision');

    // Scope filtering on dashboard works for selected frame.
    await act(async () => {
      dispatchMainMessage({
        type: 'selection:changed',
        nodes: [
          {
            nodeId: '42:1',
            nodeName: 'Hero Banner',
            nodeType: 'FRAME',
            pageId: '0:1',
            pageName: 'Home',
          },
        ],
      });
    });
    await act(async () => {
      buttonByText(mounted.container, 'Selected frame')?.click();
    });
    expect(mounted.container.textContent).toContain('No decisions linked to Hero Banner yet.');

    // Switching to File B shows loading state first instead of flashing stale File A data.
    await act(async () => {
      dispatchMainMessage({
        type: 'file:info',
        fileKey: 'file-b',
        fileName: 'Mobile App',
      });
    });
    expect(mounted.container.textContent).toContain('Checking decisions...');

    // After GET retries exhaust, error banner and Retry button appear.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mounted.container.textContent).toContain('Something went wrong.');
    expect(buttonByText(mounted.container, 'Retry')).toBeTruthy();

    // Retry succeeds with 0 decisions -> lands on FirstDecisionScreen for File B.
    failFileB = false;
    await act(async () => {
      buttonByText(mounted.container, 'Retry')?.click();
    });
    expect(mounted.container.textContent).toContain('Mobile App');
    expect(mounted.container.textContent).toContain('Document your first decision');
    expect(buttonByText(mounted.container, 'Record first decision')).toBeTruthy();
    expect(mounted.container.querySelector('[aria-label="Search decisions"]')).toBeNull();

    // Switching back to File A returns directly to the decisions dashboard.
    await act(async () => {
      dispatchMainMessage({
        type: 'file:info',
        fileKey: 'file-a',
        fileName: 'Marketing Site',
      });
    });
    expect(mounted.container.textContent).toContain('Marketing Site');
    expect(mounted.container.querySelector('[aria-label="Search decisions"]')).not.toBeNull();
    expect(mounted.container.textContent).not.toContain('Document your first decision');
  });
});

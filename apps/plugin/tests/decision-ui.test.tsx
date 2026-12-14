// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/App.js';
import { DRAFT_TTL_MS } from '../src/ui/hooks/use-decision-draft.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

async function renderNode(node: ReactNode) {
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

function setFieldValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  val: string,
) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, val);
  el.dispatchEvent(
    new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
  );
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
}

describe('File-first decision log, frame/whole-file creation, drafts, detail, links, and supersede (T-08)', () => {
  let cleanups: Array<() => Promise<void>> = [];

  beforeEach(() => {
    cleanups = [];
    vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
  });

  afterEach(async () => {
    for (const fn of cleanups) {
      await fn();
    }
    vi.restoreAllMocks();
  });

  it('LOG-1..LOG-6, DEC-1, DEC-3, DEC-4, DET-1, FIG-6, STA-2, STA-4, EDT-1, EDT-2, N-24, N-28, N-40: end-to-end decision workflow', async () => {
    const fileWorkspace = {
      id: 'ws-file-1',
      name: 'Open File',
      description: null,
      type: 'OTHER',
      figmaFileKey: 'open-file-key',
      figmaFileName: 'Open File',
      decisionCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const decisions: Array<Record<string, unknown>> = [];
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
            usage: { projects: 1, decisions: decisions.length },
            canCreateProject: true,
            canCreateDecision: true,
            emailVerified: true,
          });
        }
        if (u.includes('/api/v1/projects?fileKey=') && method === 'GET') {
          return jsonRes({ items: [fileWorkspace] });
        }
        if (u.includes('/api/v1/projects/ws-file-1/decisions') && method === 'GET') {
          const parsedUrl = new URL(u, 'http://localhost');
          const q = parsedUrl.searchParams.get('q');
          const scope = parsedUrl.searchParams.get('scope') ?? 'all';
          const nodeId = parsedUrl.searchParams.get('nodeId');
          let filtered = decisions.slice();
          if (q) {
            filtered = filtered.filter((d) =>
              String(d['title']).toLowerCase().includes(q.toLowerCase()),
            );
          }
          if (scope === 'frame' && nodeId) {
            filtered = filtered.filter((d) =>
              ((d['links'] as Array<{ nodeId: string }>) ?? []).some((l) => l.nodeId === nodeId),
            );
          }
          return jsonRes({
            items: filtered,
            totalCount: filtered.length,
            nextCursor: null,
          });
        }
        if (u.endsWith('/api/v1/projects/ws-file-1/decisions') && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          const rawLinks = (body['links'] as Array<Record<string, unknown>> | undefined) ?? [];
          const id = `dec-${decisions.length + 1}`;
          const created = {
            id,
            projectId: 'ws-file-1',
            title: body['title'],
            context: body['context'] ?? null,
            decisionMade: null,
            rationale: null,
            alternatives: null,
            rejectionReason: null,
            evidence: null,
            evidenceLinks: body['evidenceLinks'] ?? [],
            constraints: null,
            status: body['status'] ?? 'PROPOSED',
            decidedAt: body['decidedAt'] ?? new Date().toISOString(),
            replacedById: null,
            replacedBy: null,
            replaces: [],
            links: rawLinks.map((l, idx) => ({
              id: `link-${idx + 1}`,
              decisionId: id,
              fileKey: l['fileKey'],
              pageId: l['pageId'],
              nodeId: l['nodeId'],
              nodeName: l['nodeName'],
              nodeType: l['nodeType'],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            })),
            revisions: [
              {
                id: 'rev-1',
                decisionId: id,
                type: 'CREATED',
                changes: [],
                reason: null,
                createdAt: new Date().toISOString(),
              },
            ],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          decisions.push(created);
          return jsonRes(created, 201);
        }
        if (u.endsWith('/api/v1/decisions/dec-1') && method === 'GET') {
          if (!decisions[0]) {
            return jsonRes({ error: { code: 'NOT_FOUND', message: 'Decision not found' } }, 404);
          }
          return jsonRes(decisions[0]);
        }
        if (u.endsWith('/api/v1/decisions/dec-1') && method === 'PATCH') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          const existing = decisions[0];
          if (existing) {
            existing['title'] = body['title'] ?? existing['title'];
            existing['status'] = body['status'] ?? existing['status'];
            existing['revisions'] = [
              {
                id: 'rev-2',
                decisionId: 'dec-1',
                type: 'STATUS_CHANGED',
                changes: [{ field: 'status', from: 'PROPOSED', to: existing['status'] }],
                reason: body['statusReason'] ?? null,
                createdAt: new Date().toISOString(),
              },
              ...(existing['revisions'] as unknown[]),
            ];
          }
          return jsonRes(existing);
        }
        if (u.endsWith('/api/v1/decisions/dec-1') && method === 'DELETE') {
          decisions.splice(0, 1);
          return new Response(null, { status: 204 });
        }
        if (u.endsWith('/api/v1/links/link-1') && method === 'PATCH') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          const existing = decisions[0];
          if (existing) {
            existing['links'] = [
              {
                id: 'link-1',
                decisionId: 'dec-1',
                fileKey: body['fileKey'],
                pageId: body['pageId'],
                nodeId: body['nodeId'],
                nodeName: body['nodeName'],
                nodeType: body['nodeType'],
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ];
          }
          return jsonRes((existing?.['links'] as unknown[])[0]);
        }
        if (u.endsWith('/api/v1/decisions/dec-1/supersede') && method === 'POST') {
          const existing = decisions[0];
          if (existing) existing['status'] = 'SUPERSEDED';
          return jsonRes(existing);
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
      dispatchMainMessage({ type: 'file:info', fileKey: 'open-file-key', fileName: 'Open File' });
    });

    // Signed-in user on an empty Figma file lands on the dedicated first-decision screen with frame-specific copy.
    expect(mounted.container.textContent).toContain('Open File');
    expect(mounted.container.textContent).toContain('Document your first decision');
    expect(mounted.container.textContent).toContain(
      'Record why a design choice was made and link it to a specific frame in your Figma file.',
    );
    expect(mounted.container.textContent).not.toContain('overall document');
    expect(mounted.container.querySelector('[aria-label="Search decisions"]')).toBeNull();

    // Provide frames from the open Figma file.
    await act(async () => {
      dispatchMainMessage({
        type: 'frames:list',
        frames: [
          {
            nodeId: '10:1',
            nodeName: 'Card Frame',
            nodeType: 'FRAME',
            pageId: '0:1',
            pageName: 'Checkout Page',
          },
          {
            nodeId: '10:2',
            nodeName: 'Order Summary',
            nodeType: 'FRAME',
            pageId: '0:1',
            pageName: 'Checkout Page',
          },
        ],
      });
    });

    // Opening the form and clicking Back returns to FirstDecisionScreen.
    await act(async () => {
      buttonByText(mounted.container, 'Record first decision')?.click();
    });
    await act(async () => {
      buttonByText(mounted.container, 'Back')?.click();
    });
    expect(mounted.container.textContent).toContain('Document your first decision');

    // Open New decision -> DEC-3 restores recent draft keyed by (userId, fileKey).
    await act(async () => {
      buttonByText(mounted.container, 'Record first decision')?.click();
    });
    await act(async () => {
      dispatchMainMessage({
        type: 'storage:value',
        key: 'draft:user-1:open-file-key',
        value: {
          title: 'Restored Draft Title',
          status: 'PROPOSED',
          decidedAtDate: '2026-11-30',
          evidenceLinks: [],
          links: [],
          savedAt: Date.now() - 1000,
        },
      });
    });
    expect(mounted.container.textContent).toContain('Draft restored.');
    expect(mounted.container.textContent).not.toContain('Overall Figma file');
    expect((mounted.container.querySelector('#decision-title') as HTMLInputElement).value).toBe(
      'Restored Draft Title',
    );

    // Submitting without selecting a frame is blocked with clear inline validation.
    await act(async () => {
      buttonByText(mounted.container, 'Save decision')?.click();
    });
    expect(mounted.container.textContent).toContain(
      'Select at least one frame from this Figma file.',
    );

    // No manual frame dropdown or "Link selected frame(s)" button exists; selecting on canvas links automatically.
    expect(
      mounted.container.querySelector('[aria-label="Choose a frame from this Figma file"]'),
    ).toBeNull();
    expect(buttonByText(mounted.container, 'Link selected frame(s)')).toBeUndefined();

    // Selecting a frame on the canvas automatically links it into the form (FIG-1, FIG-2).
    await act(async () => {
      dispatchMainMessage({
        type: 'selection:changed',
        nodes: [
          {
            nodeId: '10:1',
            nodeName: 'Card Frame',
            nodeType: 'FRAME',
            pageId: '0:1',
            pageName: 'Checkout Page',
          },
        ],
      });
    });
    expect(mounted.container.textContent).toContain('Card Frame (FRAME)');

    // DEC-4: reject non-http URL, accept https URL.
    const evUrl = mounted.container.querySelector(
      '[aria-label="Evidence URL"]',
    ) as HTMLInputElement;
    await act(async () => {
      setFieldValue(evUrl, 'ftp://bad.example.com');
    });
    await act(async () => {
      buttonByText(mounted.container, 'Add link')?.click();
    });
    expect(mounted.container.textContent).toContain('Enter a valid http:// or https:// URL.');
    await act(async () => {
      setFieldValue(evUrl, 'https://example.com/research');
    });
    await act(async () => {
      buttonByText(mounted.container, 'Add link')?.click();
    });

    // Save first decision -> clears file-keyed draft, creates canvas marker, and navigates directly to the decisions dashboard.
    await act(async () => {
      buttonByText(mounted.container, 'Save decision')?.click();
    });
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      { pluginMessage: { type: 'storage:set', key: 'draft:user-1:open-file-key', value: null } },
      '*',
    );
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      {
        pluginMessage: {
          type: 'marker:sync',
          decisionId: 'dec-1',
          title: 'Restored Draft Title',
          fileKey: 'open-file-key',
          links: [{ nodeId: '10:1', pageId: '0:1' }],
        },
      },
      '*',
    );
    expect(mounted.container.querySelector('[aria-label="Search decisions"]')).not.toBeNull();
    expect(mounted.container.textContent).not.toContain('Document your first decision');
    expect(mounted.container.textContent).toContain('Restored Draft Title');
    expect(mounted.container.querySelector('.plugin-frame-pill')).toBeNull();
    expect(mounted.container.textContent).not.toContain('Card Frame');

    // Open the newly created decision from the dashboard to inspect detail & link workflows.
    await act(async () => {
      buttonByText(mounted.container, 'Restored Draft Title')?.click();
    });
    expect(mounted.container.textContent).toContain('Restored Draft Title');
    expect(mounted.container.textContent).toContain('Card Frame');
    expect(mounted.container.textContent).not.toContain('Page 0:1');

    // STA-1, STA-3, N-25: Proposed decisions show Accept (not Supersede) in the header.
    expect(buttonByText(mounted.container, 'Accept')).toBeTruthy();
    expect(buttonByText(mounted.container, 'Supersede')).toBeUndefined();

    // DEC-4: evidence links render as direct external anchors so clicking opens the URL in the browser.
    const evidenceAnchor = mounted.container.querySelector(
      'a.plugin-evidence-link-btn[href="https://example.com/research"]',
    ) as HTMLAnchorElement | null;
    expect(evidenceAnchor).not.toBeNull();
    expect(evidenceAnchor?.target).toBe('_blank');
    expect(evidenceAnchor?.rel).toBe('noopener noreferrer');

    // DET-1: empty optional fields (e.g. "Alternatives considered") are hidden; sole frame link cannot be removed.
    expect(mounted.container.textContent).not.toContain('Alternatives considered');
    expect(buttonByText(mounted.container, 'Remove')).toBeUndefined();

    // FIG-4, N-28: clicking link sends link:navigate; 'missing' shows "Node not found" and keeps link.
    const navLinkBtn = Array.from(mounted.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Card Frame'),
    );
    await act(async () => {
      navLinkBtn?.click();
    });
    await act(async () => {
      dispatchMainMessage({ type: 'navigate:result', result: 'missing' });
    });
    expect(mounted.container.textContent).toContain('Node not found');
    expect(mounted.container.textContent).toContain('Card Frame');

    // Detail screen is strictly read-only until Edit is clicked: no selection box, Relink, or Remove buttons even when selecting a frame on canvas.
    expect(mounted.container.textContent).not.toContain('Figma selection');
    expect(buttonByText(mounted.container, 'Add selected frame(s)')).toBeUndefined();
    expect(buttonByText(mounted.container, 'Relink')).toBeUndefined();
    expect(buttonByText(mounted.container, 'Remove')).toBeUndefined();
    await act(async () => {
      dispatchMainMessage({
        type: 'selection:changed',
        nodes: [
          {
            nodeId: '10:9',
            nodeName: 'New Card',
            nodeType: 'FRAME',
            pageId: '0:1',
            pageName: 'Checkout Page',
          },
        ],
      });
    });
    expect(mounted.container.textContent).not.toContain('New Card');
    expect(mounted.container.textContent).not.toContain('Figma selection');
    expect(buttonByText(mounted.container, 'Relink')).toBeUndefined();

    // STA-2, N-24: Edit status to REVISITED requires 5+ char reason; editing without status change does not.
    await act(async () => {
      buttonByText(mounted.container, 'Edit')?.click();
    });
    const statusSelect = mounted.container.querySelector('#decision-status') as HTMLSelectElement;
    await act(async () => {
      setFieldValue(statusSelect, 'REVISITED');
    });
    await act(async () => {
      buttonByText(mounted.container, 'Save decision')?.click();
    });
    expect(mounted.container.textContent).toContain('Enter a reason of at least 5 characters.');

    const reasonInput = mounted.container.querySelector('#status-reason') as HTMLTextAreaElement;
    await act(async () => {
      setFieldValue(reasonInput, 'Usability study showed confusion');
    });
    await act(async () => {
      buttonByText(mounted.container, 'Save decision')?.click();
    });
    expect(mounted.container.textContent).toContain('Revisited');
    expect(mounted.container.textContent).not.toContain('Revision history');

    // Re-open Edit on the now-REVISITED decision: no reason field required when status stays REVISITED,
    // and user can change the associated frame right inside Edit mode without removing it.
    await act(async () => {
      buttonByText(mounted.container, 'Edit')?.click();
    });
    expect(mounted.container.querySelector('#status-reason')).toBeNull();
    const frameLinkList = mounted.container.querySelector('.plugin-link-list');
    const frameLinkButtons = Array.from(frameLinkList?.querySelectorAll('button') ?? []).map((b) =>
      b.textContent?.trim(),
    );
    expect(frameLinkButtons).toContain('Change frame');
    expect(frameLinkButtons).not.toContain('Remove');
    await act(async () => {
      buttonByText(mounted.container, 'Change frame')?.click();
    });
    expect(mounted.container.querySelector('[aria-label="Replace frame New Card"]')).toBeNull();
    await act(async () => {
      dispatchMainMessage({
        type: 'selection:changed',
        nodes: [
          {
            nodeId: '10:2',
            nodeName: 'Order Summary',
            nodeType: 'FRAME',
            pageId: '0:1',
            pageName: 'Checkout Page',
          },
        ],
      });
    });
    expect(mounted.container.textContent).toContain('Order Summary (FRAME)');
    await act(async () => {
      buttonByText(mounted.container, 'Save decision')?.click();
    });
    expect(mounted.container.textContent).toContain('Order Summary');

    // STA-1, STA-3, N-25: Revisited decisions show Accept (not Supersede); accepting promotes to Accepted and reveals Supersede.
    expect(buttonByText(mounted.container, 'Accept')).toBeTruthy();
    expect(buttonByText(mounted.container, 'Supersede')).toBeUndefined();
    await act(async () => {
      buttonByText(mounted.container, 'Accept')?.click();
    });
    expect(mounted.container.textContent).toContain('Accepted');
    expect(buttonByText(mounted.container, 'Accept')).toBeUndefined();
    expect(buttonByText(mounted.container, 'Supersede')).toBeTruthy();

    // STA-3, N-25: Supersede screen excludes self from replacement dropdown, and once Superseded neither Accept nor Supersede is shown.
    await act(async () => {
      buttonByText(mounted.container, 'Supersede')?.click();
    });
    const optionTexts = Array.from(
      mounted.container.querySelectorAll('#replacement-select option'),
    ).map((o) => o.textContent);
    expect(optionTexts).not.toContain('Restored Draft Title');
    const supersedeReason = mounted.container.querySelector(
      '#supersede-reason',
    ) as HTMLTextAreaElement;
    await act(async () => {
      setFieldValue(supersedeReason, 'Replaced after updated navigation review');
    });
    await act(async () => {
      buttonByText(mounted.container, 'Mark superseded')?.click();
    });
    expect(mounted.container.textContent).toContain('Superseded');
    expect(buttonByText(mounted.container, 'Accept')).toBeUndefined();
    expect(buttonByText(mounted.container, 'Supersede')).toBeUndefined();
    expect(buttonByText(mounted.container, 'Edit')).toBeTruthy();
    expect(buttonByText(mounted.container, 'Delete')).toBeTruthy();

    // Return to dashboard: frame label pills are hidden on the list; no Whole file scope button or date range filter inputs exist.
    await act(async () => {
      buttonByText(mounted.container, 'Back')?.click();
    });
    expect(mounted.container.querySelector('.plugin-frame-pill')).toBeNull();
    expect(mounted.container.textContent).not.toContain('Order Summary');
    expect(mounted.container.textContent).not.toContain('No frame selected');
    expect(mounted.container.textContent).not.toContain('1 decision');
    expect(buttonByText(mounted.container, 'Whole file')).toBeUndefined();
    expect(buttonByText(mounted.container, 'All frames')).toBeTruthy();
    expect(mounted.container.querySelector('[aria-label="From date"]')).toBeNull();
    expect(mounted.container.querySelector('[aria-label="To date"]')).toBeNull();

    // LOG-3: status pills are hidden behind the Filter button menu and apply status filters when toggled.
    expect(mounted.container.querySelector('[role="menu"]')).toBeNull();
    await act(async () => {
      buttonByText(mounted.container, 'Filter')?.click();
    });
    const statusMenu = mounted.container.querySelector('[role="menu"]');
    expect(statusMenu).not.toBeNull();
    const proposedOpt = Array.from(
      statusMenu?.querySelectorAll('[role="menuitemcheckbox"]') ?? [],
    ).find((el) => el.textContent?.trim() === 'Proposed') as HTMLButtonElement | undefined;
    expect(proposedOpt).toBeTruthy();
    await act(async () => {
      proposedOpt?.click();
    });
    expect(seenUrls.some((u) => u.includes('status=PROPOSED'))).toBe(true);
    await act(async () => {
      buttonByText(mounted.container, 'Clear filters')?.click();
    });
    expect(mounted.container.querySelector('[role="menu"]')).toBeNull();

    // Selecting a canvas marker opens the actual DecisionDetailScreen (not a separate page).
    await act(async () => {
      dispatchMainMessage({
        type: 'marker:selected',
        decisionId: 'dec-1',
        frameNodeId: '10:2',
        frameName: 'Order Summary',
      });
    });
    expect(mounted.container.textContent).not.toContain('Read-only');
    expect(mounted.container.textContent).not.toContain('Associated frame');
    expect(mounted.container.textContent).toContain('Order Summary');
    expect(mounted.container.textContent).toContain('Restored Draft Title');
    expect(buttonByText(mounted.container, 'Edit')).toBeTruthy();
    expect(buttonByText(mounted.container, 'Accept')).toBeUndefined();
    expect(buttonByText(mounted.container, 'Supersede')).toBeUndefined();
    expect(buttonByText(mounted.container, 'Delete')).toBeTruthy();
    await act(async () => {
      buttonByText(mounted.container, 'Back')?.click();
    });
    expect(mounted.container.querySelector('[aria-label="Search decisions"]')).not.toBeNull();

    // Open dec-1 and test EDT-2 / N-40 delete confirmation dialog + marker:remove cleanup.
    await act(async () => {
      buttonByText(mounted.container, 'Restored Draft Title')?.click();
    });
    await act(async () => {
      buttonByText(mounted.container, 'Delete')?.click();
    });
    expect(mounted.container.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => {
      const dialogDelete = Array.from(
        mounted.container.querySelectorAll('[role="dialog"] button'),
      ).find((b) => b.textContent?.trim() === 'Delete') as HTMLButtonElement | undefined;
      dialogDelete?.click();
    });
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      { pluginMessage: { type: 'marker:remove', decisionId: 'dec-1' } },
      '*',
    );
    expect(mounted.container.textContent).toContain(
      'Record a decision linked to a frame in this file.',
    );

    // Selecting a marker whose decision was deleted (or belongs to another account, N-11) shows a clean missing state.
    await act(async () => {
      dispatchMainMessage({
        type: 'marker:selected',
        decisionId: 'dec-1',
        frameNodeId: '10:2',
        frameName: 'Order Summary',
      });
    });
    expect(mounted.container.textContent).toContain(
      'This decision is no longer available or belongs to another Motiv account.',
    );
    await act(async () => {
      buttonByText(mounted.container, 'Back to log')?.click();
    });

    // LOG-6: searching with no matches shows "Clear filters".
    const searchInput = mounted.container.querySelector(
      '[aria-label="Search decisions"]',
    ) as HTMLInputElement;
    await act(async () => {
      setFieldValue(searchInput, 'nonexistent');
    });
    await act(async () => {
      buttonByText(mounted.container, 'Search')?.click();
    });
    expect(mounted.container.textContent).toContain('Clear filters');
    expect(seenUrls.some((u) => u.includes('order=desc'))).toBe(true);
  });

  it('DEC-3: expired drafts older than 7 days are cleared instead of restored', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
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
        return jsonRes({ items: [], totalCount: 0, nextCursor: null });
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
      dispatchMainMessage({ type: 'file:info', fileKey: 'open-file-key', fileName: 'Open File' });
    });
    await act(async () => {
      buttonByText(mounted.container, 'Record first decision')?.click();
    });
    await act(async () => {
      dispatchMainMessage({
        type: 'storage:value',
        key: 'draft:user-1:open-file-key',
        value: {
          title: 'Stale Draft',
          savedAt: Date.now() - DRAFT_TTL_MS - 60_000,
        },
      });
    });

    expect((mounted.container.querySelector('#decision-title') as HTMLInputElement).value).toBe('');
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      { pluginMessage: { type: 'storage:set', key: 'draft:user-1:open-file-key', value: null } },
      '*',
    );
  });

  it('opens directly into the actual decision detail screen when launched via a marker relaunch button while checking session', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes('/api/v1/billing/plan')) {
          return jsonRes({
            plan: 'FREE',
            limits: { projects: 2, decisions: 50 },
            usage: { projects: 1, decisions: 1 },
            canCreateProject: true,
            canCreateDecision: true,
            emailVerified: true,
          });
        }
        if (u.includes('/api/v1/projects?fileKey=')) {
          return jsonRes({
            items: [
              {
                id: 'ws-1',
                name: 'Checkout File',
                description: null,
                type: 'PRODUCT',
                figmaFileKey: 'open-file-key',
                figmaFileName: 'Checkout File',
                decisionCount: 1,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
          });
        }
        if (u.endsWith('/api/v1/decisions/dec-relaunch')) {
          return jsonRes({
            id: 'dec-relaunch',
            projectId: 'ws-1',
            title: 'Use sticky CTA on checkout',
            context: 'Mobile users missed the primary CTA below the fold.',
            decisionMade: 'Pin the primary checkout CTA to the bottom viewport.',
            rationale: 'Improved completion by 14% in prototype tests.',
            alternatives: null,
            rejectionReason: null,
            evidence: null,
            evidenceLinks: [],
            constraints: null,
            status: 'ACCEPTED',
            decidedAt: '2026-12-10T00:00:00.000Z',
            replacedById: null,
            replacedBy: null,
            replaces: [],
            links: [
              {
                id: 'link-r1',
                decisionId: 'dec-relaunch',
                fileKey: 'open-file-key',
                pageId: '0:1',
                nodeId: '10:1',
                nodeName: 'Checkout Card',
                nodeType: 'FRAME',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
            revisions: [],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }
        return jsonRes({ items: [], totalCount: 0, nextCursor: null });
      }),
    );

    const mounted = await renderNode(<App />);
    cleanups.push(mounted.unmount);

    // Simulate Figma relaunch: marker:selected arrives from selection:subscribe BEFORE session restore completes.
    await act(async () => {
      dispatchMainMessage({
        type: 'marker:selected',
        decisionId: 'dec-relaunch',
        frameNodeId: '10:1',
        frameName: 'Checkout Card',
      });
      dispatchMainMessage({
        type: 'file:info',
        fileKey: 'open-file-key',
        fileName: 'Checkout File',
      });
    });

    // Now session restoration finishes -> plugin should go straight to the actual decision detail screen.
    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'ddl:currentUserId', value: 'user-1' });
    });
    await act(async () => {
      dispatchMainMessage({ type: 'storage:value', key: 'token:user-1', value: 'tok-abc' });
    });

    expect(mounted.container.textContent).not.toContain('Read-only');
    expect(mounted.container.textContent).toContain('Checkout Card');
    expect(mounted.container.textContent).toContain('Use sticky CTA on checkout');
    expect(mounted.container.textContent).toContain('Improved completion by 14%');
    expect(buttonByText(mounted.container, 'Edit')).toBeTruthy();
    expect(buttonByText(mounted.container, 'Supersede')).toBeTruthy();
    expect(buttonByText(mounted.container, 'Delete')).toBeTruthy();
    expect(buttonByText(mounted.container, 'Back')).toBeTruthy();
  });
});

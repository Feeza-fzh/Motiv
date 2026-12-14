// decision-detail-screen.tsx – read-only decision detail view with linked frame navigation and Edit/Accept/Supersede/Delete actions (DET-1, STA-1, STA-3, EDT-2, N-25, N-28, N-40).

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from '../App.js';
import { formatApiError } from '../api/client.js';
import type { DecisionDetailItem } from '../api/decision-types.js';
import { deleteDecision, getDecision, updateDecision } from '../api/decisions.js';
import { DecisionDetailBody } from '../components/decision-detail-body.js';
import { ErrorBanner } from '../components/error-banner.js';
import { FigmaLinksSection } from '../components/figma-links-section.js';
import { Spinner } from '../components/spinner.js';
import { ChevronLeftIcon } from '../components/ui-icons.js';
import { useAuth } from '../hooks/use-auth.js';
import { usePluginMessage } from '../hooks/use-plugin-message.js';
import { sendToMain } from '../plugin-bridge.js';

export function DecisionDetailScreen({ decisionId }: { decisionId: string }) {
  const { token } = useAuth();
  const { navigate } = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [decision, setDecision] = useState<DecisionDetailItem | null>(null);
  const [pendingNavLinkId, setPendingNavLinkId] = useState<string | null>(null);
  const [missingLinkIds, setMissingLinkIds] = useState<Record<string, boolean>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [busy, setBusy] = useState(false);
  const actionPending = busy || accepting;

  const loadDetail = useCallback(async () => {
    if (token === null) return;
    setLoading(true);
    setError(null);
    setActionError(null);
    setConfirmDelete(false);
    setPendingNavLinkId(null);
    setMissingLinkIds({});
    const decRes = await getDecision(decisionId, token);
    setLoading(false);
    if (!decRes.ok) {
      setError(
        decRes.code === 'NOT_FOUND'
          ? 'This decision is no longer available or belongs to another Motiv account.'
          : formatApiError(decRes),
      );
      return;
    }
    setDecision(decRes.data);
  }, [token, decisionId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  usePluginMessage(
    'navigate:result',
    useCallback(
      (msg) => {
        if (pendingNavLinkId === null) return;
        // N-28, FIG-4: show "Node not found" on missing while keeping link intact.
        setMissingLinkIds((prev) => ({ ...prev, [pendingNavLinkId]: msg.result === 'missing' }));
        setPendingNavLinkId(null);
      },
      [pendingNavLinkId],
    ),
  );

  const handleAcceptDecision = async () => {
    if (token === null || actionPending) return;
    setAccepting(true);
    setActionError(null);
    // STA-1, N-25: one-click progression from Proposed/Revisited to Accepted via PATCH.
    const res = await updateDecision(decisionId, { status: 'ACCEPTED' }, token);
    setAccepting(false);
    if (!res.ok) return setActionError(formatApiError(res));
    setDecision(res.data);
  };

  const handleDeleteDecision = async () => {
    if (token === null || actionPending) return;
    setBusy(true);
    setActionError(null);
    const res = await deleteDecision(decisionId, token);
    setBusy(false);
    setConfirmDelete(false);
    if (!res.ok) return setActionError(formatApiError(res));
    sendToMain({ type: 'marker:remove', decisionId });
    navigate({ name: 'decision-list' });
  };

  if (loading) {
    return (
      <main className="plugin-shell">
        <div className="plugin-centered">
          <Spinner label="Loading decision..." />
        </div>
      </main>
    );
  }

  if (error !== null || decision === null) {
    return (
      <main className="plugin-shell">
        <div className="plugin-centered">
          <ErrorBanner message={error ?? 'Decision not found.'} />
          <div className="plugin-row">
            <button
              type="button"
              className="plugin-btn-secondary"
              onClick={() => navigate({ name: 'decision-list' })}
            >
              Back to log
            </button>
            <button type="button" className="plugin-btn-primary" onClick={() => void loadDetail()}>
              Retry
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="plugin-shell">
      <header className="plugin-header">
        <div className="plugin-header-left">
          <button
            type="button"
            className="plugin-btn-ghost plugin-back-btn"
            onClick={() => navigate({ name: 'decision-list' })}
          >
            <ChevronLeftIcon />
            Back
          </button>
        </div>
        <div className="plugin-header-actions">
          <button
            type="button"
            className="plugin-btn-secondary plugin-btn-sm"
            disabled={actionPending}
            onClick={() => navigate({ name: 'decision-edit', decisionId })}
          >
            Edit
          </button>
          {(decision.status === 'PROPOSED' || decision.status === 'REVISITED') && (
            <button
              type="button"
              className="plugin-btn-secondary plugin-btn-sm"
              disabled={actionPending}
              onClick={() => void handleAcceptDecision()}
            >
              {accepting ? 'Accepting...' : 'Accept'}
            </button>
          )}
          {decision.status === 'ACCEPTED' && (
            <button
              type="button"
              className="plugin-btn-secondary plugin-btn-sm"
              disabled={actionPending}
              onClick={() => navigate({ name: 'decision-supersede', decisionId })}
            >
              Supersede
            </button>
          )}
          <button
            type="button"
            className="plugin-btn-ghost-danger plugin-btn-sm"
            disabled={actionPending}
            onClick={() => setConfirmDelete(true)}
          >
            Delete
          </button>
        </div>
      </header>

      <section className="plugin-body">
        {actionError !== null && <ErrorBanner message={actionError} />}

        <DecisionDetailBody
          decision={decision}
          onOpenDecision={(id) => navigate({ name: 'decision-detail', decisionId: id })}
        />

        <FigmaLinksSection
          links={decision.links}
          missingLinkIds={missingLinkIds}
          onNavigateLink={(link) => setPendingNavLinkId(link.id)}
        />
      </section>

      {confirmDelete && (
        <div
          className="plugin-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Delete decision"
        >
          <div className="plugin-modal-card">
            <h2 className="plugin-title">Delete decision</h2>
            <p className="plugin-subtitle">
              Delete <strong>{decision.title}</strong>? Any decision it replaced will be marked
              Revisited.
            </p>
            <div className="plugin-modal-actions">
              <button
                type="button"
                className="plugin-btn-secondary"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="plugin-btn-danger"
                disabled={busy}
                onClick={() => void handleDeleteDecision()}
              >
                {busy ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

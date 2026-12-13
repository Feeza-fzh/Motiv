// marker-decision-screen.tsx – dedicated strictly read-only decision detail view opened from a canvas marker.
// DET-1, FIG-4, N-11, N-28, UI-1: displays all recorded decision fields with zero edit controls and clear loading/missing/error states.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from '../App.js';
import { formatApiError } from '../api/client.js';
import type { DecisionDetailItem } from '../api/decision-types.js';
import { getDecision } from '../api/decisions.js';
import { DecisionDetailBody } from '../components/decision-detail-body.js';
import { ErrorBanner } from '../components/error-banner.js';
import { FigmaLinksSection } from '../components/figma-links-section.js';
import { NodeTypeIcon } from '../components/node-type-icon.js';
import { Spinner } from '../components/spinner.js';
import { ChevronLeftIcon } from '../components/ui-icons.js';
import { useAuth } from '../hooks/use-auth.js';
import { usePluginMessage } from '../hooks/use-plugin-message.js';
import { sendToMain } from '../plugin-bridge.js';

type Props = {
  decisionId: string;
  frameNodeId: string;
  frameName: string | null;
};

type LoadState =
  | { kind: 'loading' }
  | { kind: 'missing'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'loaded'; decision: DecisionDetailItem };

export function MarkerDecisionScreen({ decisionId, frameNodeId, frameName }: Props) {
  const { token } = useAuth();
  const { navigate } = useRouter();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [pendingNavLinkId, setPendingNavLinkId] = useState<string | null>(null);
  const [missingLinkIds, setMissingLinkIds] = useState<Record<string, boolean>>({});

  const loadDecision = useCallback(async () => {
    if (token === null) return;
    setState({ kind: 'loading' });
    const res = await getDecision(decisionId, token);
    if (!res.ok) {
      if (res.code === 'NOT_FOUND') {
        setState({
          kind: 'missing',
          message: 'This decision is no longer available or belongs to another Motiv account.',
        });
        return;
      }
      setState({ kind: 'error', message: formatApiError(res) });
      return;
    }
    setState({ kind: 'loaded', decision: res.data });
  }, [token, decisionId]);

  useEffect(() => {
    void loadDecision();
  }, [loadDecision]);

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

  const renderHeader = () => (
    <header className="plugin-header">
      <div className="plugin-header-left">
        <button
          type="button"
          className="plugin-btn-ghost plugin-back-btn"
          onClick={() => navigate({ name: 'decision-list' })}
        >
          <ChevronLeftIcon />
          Dashboard
        </button>
      </div>
      <div className="plugin-header-actions">
        <span className="plugin-readonly-pill">Read-only</span>
      </div>
    </header>
  );

  if (state.kind === 'loading') {
    return (
      <main className="plugin-shell">
        {renderHeader()}
        <div className="plugin-centered">
          <Spinner label="Loading decision..." />
        </div>
      </main>
    );
  }

  if (state.kind === 'missing') {
    return (
      <main className="plugin-shell">
        {renderHeader()}
        <div className="plugin-centered">
          <ErrorBanner message={state.message} />
          <button
            type="button"
            className="plugin-btn-secondary"
            onClick={() => navigate({ name: 'decision-list' })}
          >
            Back to dashboard
          </button>
        </div>
      </main>
    );
  }

  if (state.kind === 'error') {
    return (
      <main className="plugin-shell">
        {renderHeader()}
        <div className="plugin-centered">
          <ErrorBanner message={state.message} />
          <div className="plugin-row">
            <button
              type="button"
              className="plugin-btn-secondary"
              onClick={() => navigate({ name: 'decision-list' })}
            >
              Back to dashboard
            </button>
            <button
              type="button"
              className="plugin-btn-primary"
              onClick={() => void loadDecision()}
            >
              Retry
            </button>
          </div>
        </div>
      </main>
    );
  }

  const { decision } = state;
  const matchedLink = decision.links.find((l) => l.nodeId === frameNodeId) ?? decision.links[0];
  const displayFrameName =
    (frameName && frameName.trim().length > 0 ? frameName : null) ??
    matchedLink?.nodeName ??
    frameNodeId;
  const displayNodeType = matchedLink?.nodeType ?? 'FRAME';

  return (
    <main className="plugin-shell">
      {renderHeader()}

      <section className="plugin-body" aria-label="Read-only decision details">
        <div className="plugin-marker-frame-banner">
          <span className="plugin-section-heading">Associated frame</span>
          {matchedLink ? (
            <button
              type="button"
              className="plugin-item-title-btn plugin-row"
              style={{ fontSize: 'var(--plugin-typography-font-size-body)', minWidth: 0 }}
              onClick={() => {
                setPendingNavLinkId(matchedLink.id);
                sendToMain({
                  type: 'link:navigate',
                  pageId: matchedLink.pageId,
                  nodeId: matchedLink.nodeId,
                });
              }}
            >
              <NodeTypeIcon nodeType={displayNodeType} />
              <span>{displayFrameName}</span>
            </button>
          ) : (
            <span className="plugin-row">
              <NodeTypeIcon nodeType={displayNodeType} />
              <span>{displayFrameName}</span>
            </span>
          )}
        </div>

        <DecisionDetailBody
          decision={decision}
          onOpenDecision={(id) =>
            navigate({ name: 'marker-detail', decisionId: id, frameNodeId, frameName })
          }
        />

        {decision.links.length > 0 && (
          <FigmaLinksSection
            links={decision.links}
            missingLinkIds={missingLinkIds}
            onNavigateLink={(link) => setPendingNavLinkId(link.id)}
          />
        )}
      </section>
    </main>
  );
}

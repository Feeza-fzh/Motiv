// decision-list-screen.tsx – file-first decision log scoped to the open Figma file and live frame selection.
// Displays figma.root.name as a read-only document label with zero manual project setup (LOG-1..LOG-6, FIG-6).

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { DecisionScope, DecisionStatus } from '@ddl/shared';
import { useRouter } from '../App.js';
import { formatApiError } from '../api/client.js';
import type { DecisionSummaryItem } from '../api/decision-types.js';
import { buildDecisionQueryString, listDecisions } from '../api/decisions.js';
import { DecisionFilterBar } from '../components/decision-filter-bar.js';
import { ErrorBanner } from '../components/error-banner.js';
import { Spinner } from '../components/spinner.js';
import { StatusBadge } from '../components/status-badge.js';
import { DocumentEmptyIcon, FileDocumentIcon } from '../components/ui-icons.js';
import { useAuth } from '../hooks/use-auth.js';
import { useFigmaFile } from '../hooks/use-figma-file.js';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'loaded'; items: DecisionSummaryItem[]; totalCount: number; nextCursor: string | null };

export function DecisionListScreen() {
  const { token, signOut } = useAuth();
  const {
    fileName,
    fileReady,
    selectedNodes,
    workspaceId,
    workspaceReady,
    workspaceError,
    refreshWorkspace,
  } = useFigmaFile();
  const { navigate } = useRouter();

  const [scope, setScope] = useState<DecisionScope>('all');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [statuses, setStatuses] = useState<DecisionStatus[]>([]);
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);

  const activeNode = selectedNodes[0] ?? null;
  const activeNodeId = scope === 'frame' ? activeNode?.nodeId : undefined;

  const hasFilters = appliedQuery.trim().length > 0 || statuses.length > 0;

  const fetchDecisions = useCallback(
    async (cursor?: string | null) => {
      if (token === null || !fileReady || !workspaceReady) return;
      if (workspaceError !== null) {
        setState({ kind: 'error', message: workspaceError });
        return;
      }
      if (workspaceId === null) {
        setState({ kind: 'loaded', items: [], totalCount: 0, nextCursor: null });
        return;
      }
      if (scope === 'frame' && !activeNodeId) {
        setState({ kind: 'loaded', items: [], totalCount: 0, nextCursor: null });
        return;
      }

      if (cursor) setLoadingMore(true);
      else setState({ kind: 'loading' });

      const qs = buildDecisionQueryString({
        q: appliedQuery,
        statuses,
        scope,
        nodeId: activeNodeId,
        order,
        cursor,
      });
      const res = await listDecisions(workspaceId, qs, token);
      if (cursor) setLoadingMore(false);

      if (!res.ok) {
        if (!cursor) setState({ kind: 'error', message: formatApiError(res) });
        return;
      }

      if (cursor) {
        setState((prev) =>
          prev.kind === 'loaded'
            ? {
                kind: 'loaded',
                items: [...prev.items, ...res.data.items],
                totalCount: res.data.totalCount,
                nextCursor: res.data.nextCursor,
              }
            : prev,
        );
      } else {
        setState({
          kind: 'loaded',
          items: res.data.items,
          totalCount: res.data.totalCount,
          nextCursor: res.data.nextCursor,
        });
      }
    },
    [
      token,
      fileReady,
      workspaceReady,
      workspaceError,
      workspaceId,
      scope,
      activeNodeId,
      appliedQuery,
      statuses,
      order,
    ],
  );

  useEffect(() => {
    void fetchDecisions();
  }, [fetchDecisions]);

  const toggleStatus = (target: DecisionStatus) => {
    setStatuses((prev) =>
      prev.includes(target) ? prev.filter((s) => s !== target) : [...prev, target],
    );
  };

  const clearFilters = () => {
    setSearchInput('');
    setAppliedQuery('');
    setStatuses([]);
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setAppliedQuery(searchInput);
  };

  const handleRetry = () => {
    if (workspaceError !== null) {
      void refreshWorkspace();
    } else {
      void fetchDecisions();
    }
  };

  const displayFileName = fileName.trim() || 'Untitled Figma file';

  const renderEmptyState = () => {
    if (hasFilters) {
      return (
        <>
          <p className="plugin-subtitle">No decisions match these filters.</p>
          <button type="button" className="plugin-btn-secondary" onClick={clearFilters}>
            Clear filters
          </button>
        </>
      );
    }

    if (scope === 'frame' && activeNode === null) {
      return (
        <>
          <p className="plugin-subtitle">
            Select a frame on the canvas to view decisions linked to it.
          </p>
          <button type="button" className="plugin-btn-secondary" onClick={() => setScope('all')}>
            Show all decisions
          </button>
        </>
      );
    }

    if (scope === 'frame' && activeNode !== null) {
      return (
        <>
          <p className="plugin-subtitle">
            No decisions linked to <strong>{activeNode.nodeName || activeNode.nodeId}</strong> yet.
          </p>
          <div className="plugin-row">
            <button
              type="button"
              className="plugin-btn-primary"
              onClick={() => navigate({ name: 'decision-create' })}
            >
              New decision
            </button>
            <button type="button" className="plugin-btn-ghost" onClick={() => setScope('all')}>
              Show all
            </button>
          </div>
        </>
      );
    }

    return (
      <>
        <p className="plugin-subtitle">Record a decision linked to a frame in this file.</p>
        <button
          type="button"
          className="plugin-btn-primary"
          onClick={() => navigate({ name: 'decision-create' })}
        >
          Record decision
        </button>
      </>
    );
  };

  return (
    <main className="plugin-shell">
      <header className="plugin-header">
        <div className="plugin-file-identity" title={displayFileName}>
          <span className="plugin-file-icon">
            <FileDocumentIcon />
          </span>
          <h1 className="plugin-title" aria-label="Current Figma file">
            {fileReady ? displayFileName : 'Detecting file...'}
          </h1>
        </div>
        <div className="plugin-header-actions">
          <button
            type="button"
            className="plugin-btn-primary plugin-btn-sm"
            disabled={!fileReady}
            onClick={() => navigate({ name: 'decision-create' })}
          >
            New decision
          </button>
          <button
            type="button"
            className="plugin-btn-secondary plugin-btn-sm"
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        </div>
      </header>

      <DecisionFilterBar
        scope={scope}
        onScopeChange={setScope}
        searchInput={searchInput}
        onSearchInputChange={setSearchInput}
        onSearchSubmit={handleSearchSubmit}
        statuses={statuses}
        onToggleStatus={toggleStatus}
        order={order}
        onToggleOrder={() => setOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
        hasFilters={hasFilters}
        onClearFilters={clearFilters}
      />

      <section
        className={
          state.kind === 'loaded' && state.items.length > 0
            ? 'plugin-body plugin-body-flush'
            : 'plugin-body'
        }
        aria-label="Decision results"
      >
        {state.kind === 'loading' && (
          <div className="plugin-centered">
            <Spinner label="Loading decisions..." />
          </div>
        )}

        {state.kind === 'error' && (
          <div className="plugin-centered">
            <ErrorBanner message={state.message} />
            <button type="button" className="plugin-btn-primary" onClick={handleRetry}>
              Retry
            </button>
          </div>
        )}

        {state.kind === 'loaded' && state.items.length === 0 && (
          <div className="plugin-centered">
            <span className="plugin-empty-icon">
              <DocumentEmptyIcon />
            </span>
            {renderEmptyState()}
          </div>
        )}

        {state.kind === 'loaded' && state.items.length > 0 && (
          <div className="plugin-list">
            {state.items.map((item) => (
              <article key={item.id} className="plugin-list-item">
                <div className="plugin-item-meta">
                  <StatusBadge status={item.status} />
                  <span className="plugin-caption">{item.decidedAt.slice(0, 10)}</span>
                </div>
                <button
                  type="button"
                  className="plugin-item-title-btn"
                  onClick={() => navigate({ name: 'decision-detail', decisionId: item.id })}
                >
                  {item.title}
                </button>
                {item.replacedBy && (
                  <p className="plugin-caption">
                    Superseded by{' '}
                    <button
                      type="button"
                      className="plugin-btn-link"
                      onClick={() =>
                        navigate({
                          name: 'decision-detail',
                          decisionId: item.replacedBy?.id ?? item.id,
                        })
                      }
                    >
                      {item.replacedBy.title}
                    </button>
                  </p>
                )}
              </article>
            ))}

            {state.nextCursor !== null && (
              <div className="plugin-list-footer">
                <button
                  type="button"
                  className="plugin-btn-secondary plugin-full-width"
                  disabled={loadingMore}
                  onClick={() => void fetchDecisions(state.nextCursor)}
                >
                  {loadingMore ? 'Loading...' : 'Load more'}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

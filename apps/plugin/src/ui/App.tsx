// App.tsx – plugin UI root with conditional first-decision onboarding, file-first router, session restoration, and offline recovery.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ErrorBanner } from './components/error-banner.js';
import { Spinner } from './components/spinner.js';
import { WindowResizeHandle } from './components/window-resize-handle.js';
import { AuthContext, useAuthState } from './hooks/use-auth.js';
import { FigmaFileContext, useFigmaFileState } from './hooks/use-figma-file.js';
import { usePluginMessage } from './hooks/use-plugin-message.js';
import { sendToMain } from './plugin-bridge.js';
import { DecisionDetailScreen } from './screens/decision-detail-screen.js';
import { DecisionFormScreen } from './screens/decision-form-screen.js';
import { DecisionListScreen } from './screens/decision-list-screen.js';
import { FirstDecisionScreen } from './screens/first-decision-screen.js';
import { MarkerDecisionScreen } from './screens/marker-decision-screen.js';
import { SignInScreen } from './screens/sign-in-screen.js';
import { SupersedeScreen } from './screens/supersede-screen.js';

export type Route =
  | { name: 'first-decision' }
  | { name: 'decision-list' }
  | { name: 'decision-create'; isFirstDecision?: boolean }
  | { name: 'decision-edit'; decisionId: string }
  | { name: 'decision-detail'; decisionId: string }
  | { name: 'marker-detail'; decisionId: string; frameNodeId: string; frameName: string | null }
  | { name: 'decision-supersede'; decisionId: string };

type RouterState = {
  route: Route;
  navigate: (route: Route) => void;
};

const RouterContext = createContext<RouterState | null>(null);

export function useRouter(): RouterState {
  const ctx = useContext(RouterContext);
  if (ctx === null) {
    throw new Error('useRouter must be used inside App');
  }
  return ctx;
}

export function App() {
  const auth = useAuthState();
  const figmaFile = useFigmaFileState({
    token: auth.token,
    enabled: auth.isSignedIn,
  });
  const [route, setRoute] = useState<Route>({ name: 'decision-list' });
  const [resolvedFileKey, setResolvedFileKey] = useState<string | null>(null);
  const [pendingMarker, setPendingMarker] = useState<{
    decisionId: string;
    frameNodeId: string;
    frameName: string | null;
  } | null>(null);

  const routeRef = useRef<Route>(route);
  routeRef.current = route;

  const currentFileMarker = figmaFile.fileReady ? (figmaFile.fileKey ?? '__no-file-key__') : null;

  usePluginMessage(
    'marker:selected',
    useCallback((msg) => {
      // Never interrupt an active create/edit form with an accidental canvas marker click.
      const currentName = routeRef.current.name;
      if (currentName === 'decision-create' || currentName === 'decision-edit') {
        return;
      }
      setPendingMarker({
        decisionId: msg.decisionId,
        frameNodeId: msg.frameNodeId,
        frameName: msg.frameName,
      });
    }, []),
  );

  useEffect(() => {
    if (auth.status === 'signed-out') {
      setResolvedFileKey(null);
      setPendingMarker(null);
      setRoute({ name: 'decision-list' });
    }
  }, [auth.status]);

  // Re-snap existing canvas markers when the workspace is ready on the open Figma file.
  useEffect(() => {
    if (!auth.isSignedIn || currentFileMarker === null || !figmaFile.workspaceReady) {
      return;
    }
    sendToMain({ type: 'marker:reconcile' });
  }, [auth.isSignedIn, currentFileMarker, figmaFile.workspaceReady]);

  // Open read-only marker detail view whenever a canvas marker is selected (including on relaunch).
  useEffect(() => {
    if (
      pendingMarker === null ||
      !auth.isSignedIn ||
      currentFileMarker === null ||
      !figmaFile.workspaceReady
    ) {
      return;
    }
    setResolvedFileKey(currentFileMarker);
    setRoute({
      name: 'marker-detail',
      decisionId: pendingMarker.decisionId,
      frameNodeId: pendingMarker.frameNodeId,
      frameName: pendingMarker.frameName,
    });
    setPendingMarker(null);
  }, [pendingMarker, auth.isSignedIn, currentFileMarker, figmaFile.workspaceReady]);

  // Resolve initial landing screen per Figma file based on whether that file has any decisions.
  useEffect(() => {
    if (
      !auth.isSignedIn ||
      currentFileMarker === null ||
      !figmaFile.workspaceReady ||
      figmaFile.workspaceError !== null ||
      pendingMarker !== null
    ) {
      return;
    }
    if (resolvedFileKey === currentFileMarker) {
      return;
    }
    setResolvedFileKey(currentFileMarker);
    setRoute(
      figmaFile.fileDecisionCount === 0 ? { name: 'first-decision' } : { name: 'decision-list' },
    );
  }, [
    auth.isSignedIn,
    currentFileMarker,
    figmaFile.workspaceReady,
    figmaFile.workspaceError,
    figmaFile.fileDecisionCount,
    resolvedFileKey,
    pendingMarker,
  ]);

  const renderContent = () => {
    if (auth.status === 'checking') {
      return (
        <main className="plugin-shell">
          <div className="plugin-centered">
            <Spinner label="Restoring session..." />
          </div>
        </main>
      );
    }

    if (auth.status === 'offline-restoring') {
      return (
        <main className="plugin-shell">
          <div className="plugin-centered">
            <div className="plugin-signin-box">
              <ErrorBanner
                message={
                  auth.sessionNotice ??
                  'You are offline. Connect to the internet to restore your session.'
                }
              />
              <div className="plugin-row">
                <button
                  type="button"
                  className="plugin-btn-primary"
                  onClick={() => void auth.retrySessionRestore()}
                >
                  Retry
                </button>
                <button
                  type="button"
                  className="plugin-btn-secondary"
                  onClick={() => void auth.signOut()}
                >
                  Sign out
                </button>
              </div>
            </div>
          </div>
        </main>
      );
    }

    if (!auth.isSignedIn) {
      return <SignInScreen />;
    }

    if (!figmaFile.fileReady || !figmaFile.workspaceReady) {
      return (
        <main className="plugin-shell">
          <div className="plugin-centered">
            <Spinner label="Checking decisions..." />
          </div>
        </main>
      );
    }

    if (figmaFile.workspaceError !== null && resolvedFileKey !== currentFileMarker) {
      return (
        <main className="plugin-shell">
          <div className="plugin-centered">
            <div className="plugin-signin-box">
              <ErrorBanner message={figmaFile.workspaceError} />
              <div className="plugin-row">
                <button
                  type="button"
                  className="plugin-btn-primary"
                  onClick={() => void figmaFile.refreshWorkspace()}
                >
                  Retry
                </button>
                <button
                  type="button"
                  className="plugin-btn-secondary"
                  onClick={() => void auth.signOut()}
                >
                  Sign out
                </button>
              </div>
            </div>
          </div>
        </main>
      );
    }

    // Avoid a one-frame flash of the dashboard before the landing effect commits for a new file.
    let activeRoute: Route = route;
    if (pendingMarker !== null) {
      activeRoute = {
        name: 'marker-detail',
        decisionId: pendingMarker.decisionId,
        frameNodeId: pendingMarker.frameNodeId,
        frameName: pendingMarker.frameName,
      };
    } else if (resolvedFileKey !== currentFileMarker) {
      activeRoute =
        figmaFile.fileDecisionCount === 0 ? { name: 'first-decision' } : { name: 'decision-list' };
    }

    switch (activeRoute.name) {
      case 'first-decision':
        return <FirstDecisionScreen />;
      case 'decision-create':
        return <DecisionFormScreen mode="create" isFirstDecision={activeRoute.isFirstDecision} />;
      case 'decision-edit':
        return <DecisionFormScreen mode="edit" decisionId={activeRoute.decisionId} />;
      case 'decision-detail':
        return <DecisionDetailScreen decisionId={activeRoute.decisionId} />;
      case 'marker-detail':
        return (
          <MarkerDecisionScreen
            decisionId={activeRoute.decisionId}
            frameNodeId={activeRoute.frameNodeId}
            frameName={activeRoute.frameName}
          />
        );
      case 'decision-supersede':
        return <SupersedeScreen decisionId={activeRoute.decisionId} />;
      case 'decision-list':
      default:
        return <DecisionListScreen />;
    }
  };

  return (
    <AuthContext.Provider value={auth}>
      <FigmaFileContext.Provider value={figmaFile}>
        <RouterContext.Provider value={{ route, navigate: setRoute }}>
          {renderContent()}
          <WindowResizeHandle />
        </RouterContext.Provider>
      </FigmaFileContext.Provider>
    </AuthContext.Provider>
  );
}

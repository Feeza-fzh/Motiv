// markers.ts – sync, track, reconcile, and remove Motiv canvas decision markers.
// A-01, A-02, L-04: uses async dynamic-page APIs and active-page nodechange events.

import {
  createMarkerNode,
  formatMarkerName,
  MARKER_DECISION_ID_KEY,
  MARKER_FLAG_KEY,
  MARKER_FRAME_ID_KEY,
  MARKER_GAP,
  MARKER_OFFSET_Y,
  MARKER_SIZE,
  readMarkerMetadata,
  readNodeRect,
  safeGetPluginData,
  type NodeRect,
} from './marker-node.js';
import { getPageForNode } from './selection.js';

export {
  findMotivMarkerAncestor,
  isMotivMarkerNode,
  MARKER_DECISION_ID_KEY,
  MARKER_FILE_KEY,
  MARKER_FLAG_KEY,
  MARKER_FRAME_ID_KEY,
  readMarkerMetadata,
  type MarkerMetadata,
} from './marker-node.js';

const GEOMETRY_PROPS = new Set(['x', 'y', 'width', 'height', 'relativeTransform', 'parent']);

let trackedPage: PageNode | null = null;
let trackedPageListener: ((event: NodeChangeEvent) => void) | null = null;
let isMutatingMarkers = false;

function collectMarkersOnPage(page: PageNode): SceneNode[] {
  const out: SceneNode[] = [];
  if (!Array.isArray(page.children)) {
    return out;
  }
  for (const child of page.children) {
    if (safeGetPluginData(child, MARKER_FLAG_KEY) === '1') {
      out.push(child);
    }
  }
  return out;
}

function positionMarkersForFrame(page: PageNode, frameNodeId: string, rect: NodeRect): void {
  const markers = collectMarkersOnPage(page)
    .filter((m) => safeGetPluginData(m, MARKER_FRAME_ID_KEY) === frameNodeId)
    .sort((a, b) =>
      safeGetPluginData(a, MARKER_DECISION_ID_KEY).localeCompare(
        safeGetPluginData(b, MARKER_DECISION_ID_KEY),
      ),
    );

  markers.forEach((marker, idx) => {
    const nextX = rect.x + rect.width - MARKER_SIZE - idx * (MARKER_SIZE + MARKER_GAP);
    const nextY = rect.y - MARKER_SIZE - MARKER_OFFSET_Y;
    if (marker.x !== nextX) {
      marker.x = nextX;
    }
    if (marker.y !== nextY) {
      marker.y = nextY;
    }
  });
}

async function listAllPagesLoaded(): Promise<PageNode[]> {
  const pages: PageNode[] = [];
  const current = figma.currentPage;
  if (current) {
    pages.push(current);
  }
  const rootChildren = figma.root?.children;
  if (Array.isArray(rootChildren)) {
    for (const page of rootChildren) {
      if (page.type === 'PAGE' && page.id !== current?.id) {
        if (typeof page.loadAsync === 'function') {
          await page.loadAsync();
        }
        pages.push(page);
      }
    }
  }
  return pages;
}

async function relayoutAffectedFrames(affectedFrames: Map<string, PageNode>): Promise<void> {
  for (const [key, page] of affectedFrames) {
    const frameNodeId = key.slice(key.indexOf('\0') + 1);
    const frameNode = await figma.getNodeByIdAsync(frameNodeId);
    if (frameNode === null || getPageForNode(frameNode)?.id !== page.id) {
      continue;
    }
    const rect = readNodeRect(frameNode);
    if (rect !== null) {
      positionMarkersForFrame(page, frameNodeId, rect);
    }
  }
}

/** Create/update markers for a saved or edited decision and remove markers for unlinked frames. */
export async function syncDecisionMarkers(options: {
  decisionId: string;
  title: string;
  fileKey: string;
  links: Array<{ nodeId: string; pageId: string }>;
}): Promise<void> {
  isMutatingMarkers = true;
  try {
    const targetIds = new Set(options.links.map((l) => l.nodeId));
    const existingKeys = new Set<string>();
    const affectedFrames = new Map<string, PageNode>();
    const pages = await listAllPagesLoaded();

    for (const page of pages) {
      for (const marker of collectMarkersOnPage(page)) {
        const meta = readMarkerMetadata(marker);
        if (meta === null || meta.decisionId !== options.decisionId) {
          continue;
        }
        if (!targetIds.has(meta.frameNodeId)) {
          marker.remove();
          affectedFrames.set(`${page.id}\0${meta.frameNodeId}`, page);
        } else {
          marker.name = formatMarkerName(options.title);
          existingKeys.add(meta.frameNodeId);
          affectedFrames.set(`${page.id}\0${meta.frameNodeId}`, page);
        }
      }
    }

    for (const nodeId of targetIds) {
      if (existingKeys.has(nodeId)) {
        continue;
      }
      const frameNode = await figma.getNodeByIdAsync(nodeId);
      const page = frameNode ? getPageForNode(frameNode) : null;
      if (frameNode === null || page === null) {
        continue;
      }
      createMarkerNode({
        page,
        decisionId: options.decisionId,
        frameNodeId: nodeId,
        fileKey: options.fileKey,
        title: options.title,
      });
      affectedFrames.set(`${page.id}\0${nodeId}`, page);
    }

    await relayoutAffectedFrames(affectedFrames);
  } finally {
    isMutatingMarkers = false;
  }
}

/** Delete every canvas marker associated with a deleted decision across all pages. */
export async function removeDecisionMarkers(decisionId: string): Promise<void> {
  isMutatingMarkers = true;
  try {
    const pages = await listAllPagesLoaded();
    const affectedFrames = new Map<string, PageNode>();

    for (const page of pages) {
      for (const marker of collectMarkersOnPage(page)) {
        const meta = readMarkerMetadata(marker);
        if (meta === null || meta.decisionId !== decisionId) {
          continue;
        }
        marker.remove();
        affectedFrames.set(`${page.id}\0${meta.frameNodeId}`, page);
      }
    }

    await relayoutAffectedFrames(affectedFrames);
  } finally {
    isMutatingMarkers = false;
  }
}

/** Re-snap existing markers on a page to their frames' live bounds and drop orphaned markers. */
export async function reconcilePageMarkers(page: PageNode = figma.currentPage): Promise<void> {
  if (!page) {
    return;
  }
  const markers = collectMarkersOnPage(page);
  if (markers.length === 0) {
    return;
  }

  isMutatingMarkers = true;
  try {
    const byFrame = new Map<string, SceneNode[]>();
    for (const marker of markers) {
      const meta = readMarkerMetadata(marker);
      if (meta === null) {
        continue;
      }
      const list = byFrame.get(meta.frameNodeId) ?? [];
      list.push(marker);
      byFrame.set(meta.frameNodeId, list);
    }

    for (const [frameNodeId, frameMarkers] of byFrame) {
      const frameNode = await figma.getNodeByIdAsync(frameNodeId);
      if (frameNode === null || getPageForNode(frameNode)?.id !== page.id) {
        // Frame was deleted or moved off this page; clean up orphaned canvas marker while leaving backend links intact (N-28).
        for (const orphan of frameMarkers) {
          orphan.remove();
        }
        continue;
      }
      const rect = readNodeRect(frameNode);
      if (rect !== null) {
        positionMarkersForFrame(page, frameNodeId, rect);
      }
      for (const marker of frameMarkers) {
        if (typeof marker.setRelaunchData === 'function') {
          marker.setRelaunchData({ open: '' });
        }
      }
    }
  } finally {
    isMutatingMarkers = false;
  }
}

/** Attach live nodechange tracking on the active page (no loadAllPagesAsync required under L-04). */
export function attachPageMarkerTracking(page: PageNode = figma.currentPage): void {
  if (!page) {
    return;
  }
  if (trackedPage === page && trackedPageListener !== null) {
    return;
  }
  resetPageMarkerTracking();
  if (typeof page.on !== 'function') {
    return;
  }

  trackedPage = page;
  trackedPageListener = (event: NodeChangeEvent) => {
    if (isMutatingMarkers) {
      return;
    }
    const pageMarkers = collectMarkersOnPage(page);
    if (pageMarkers.length === 0) {
      return;
    }
    const markerIds = new Set(pageMarkers.map((m) => m.id));
    let needsReconcile = false;
    for (const change of event.nodeChanges) {
      if (markerIds.has(change.id)) {
        continue;
      }
      if (change.type === 'DELETE') {
        needsReconcile = true;
        break;
      }
      if (
        change.type === 'PROPERTY_CHANGE' &&
        change.properties.some((prop) => GEOMETRY_PROPS.has(prop))
      ) {
        needsReconcile = true;
        break;
      }
    }
    if (needsReconcile) {
      void reconcilePageMarkers(page);
    }
  };

  page.on('nodechange', trackedPageListener);
}

/** Detach active page nodechange listener (used on page switch and test cleanup). */
export function resetPageMarkerTracking(): void {
  if (
    trackedPage !== null &&
    trackedPageListener !== null &&
    typeof trackedPage.off === 'function'
  ) {
    trackedPage.off('nodechange', trackedPageListener);
  }
  trackedPage = null;
  trackedPageListener = null;
  isMutatingMarkers = false;
}

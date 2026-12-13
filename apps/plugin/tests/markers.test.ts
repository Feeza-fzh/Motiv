import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MainToUiMessage } from '@ddl/shared';
import {
  MARKER_DECISION_ID_KEY,
  MARKER_FILE_KEY,
  MARKER_FLAG_KEY,
  MARKER_FRAME_ID_KEY,
  resetPageMarkerTracking,
} from '../src/main/markers.js';
import { processUiMessage, resetFileInfoState } from '../src/main/messages.js';
import { resetSelectionSubscription } from '../src/main/selection.js';

type MockNode = {
  id: string;
  name: string;
  type: string;
  parent: MockNode | null;
  children: MockNode[];
  x: number;
  y: number;
  width: number;
  height: number;
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number };
  cornerRadius?: number;
  clipsContent?: boolean;
  fills?: unknown[];
  strokes?: unknown[];
  strokeWeight?: number;
  effects?: unknown[];
  expanded?: boolean;
  pluginData: Map<string, string>;
  relaunchData?: Record<string, string>;
  getPluginData: (key: string) => string;
  setPluginData: (key: string, value: string) => void;
  setRelaunchData: (data: Record<string, string>) => void;
  resize: (w: number, h: number) => void;
  appendChild: (child: MockNode) => void;
  remove: () => void;
  on?: (type: string, cb: (event: unknown) => void) => void;
  off?: (type: string, cb: (event: unknown) => void) => void;
  loadAsync?: () => Promise<void>;
  selection?: MockNode[];
};

let seq = 0;

function makeNode(
  props: Partial<MockNode> & { id: string; name: string; type: string },
  registry: Map<string, MockNode>,
): MockNode {
  const pluginData = new Map<string, string>();
  const node: MockNode = {
    parent: null,
    children: [],
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    pluginData,
    getPluginData: (key) => pluginData.get(key) ?? '',
    setPluginData: (key, value) => {
      pluginData.set(key, value);
    },
    setRelaunchData: (data) => {
      node.relaunchData = data;
    },
    resize: (w, h) => {
      node.width = w;
      node.height = h;
    },
    appendChild: (child) => {
      if (child.parent) {
        child.parent.children = child.parent.children.filter((c) => c !== child);
      }
      child.parent = node;
      node.children.push(child);
    },
    remove: () => {
      if (node.parent) {
        node.parent.children = node.parent.children.filter((c) => c !== node);
        node.parent = null;
      }
      registry.delete(node.id);
    },
    ...props,
  };
  registry.set(node.id, node);
  return node;
}

describe('Canvas decision markers (main thread, A-01, A-02, L-04, N-20, N-28, T-08)', () => {
  let registry: Map<string, MockNode>;
  let page1: MockNode;
  let page2: MockNode;
  let frameA: MockNode;
  let frameB: MockNode;
  let posted: unknown[];
  let figmaListeners: Map<string, Array<() => void>>;
  let pageNodeChangeListeners: Map<string, Array<(event: unknown) => void>>;

  beforeEach(() => {
    seq = 0;
    registry = new Map();
    posted = [];
    figmaListeners = new Map();
    pageNodeChangeListeners = new Map();

    const doc = makeNode({ id: '0:0', name: 'Checkout File', type: 'DOCUMENT' }, registry);
    page1 = makeNode({ id: '0:1', name: 'Flows', type: 'PAGE', selection: [] }, registry);
    page2 = makeNode({ id: '0:2', name: 'Archive', type: 'PAGE', selection: [] }, registry);

    for (const p of [page1, page2]) {
      p.loadAsync = vi.fn(async () => {});
      p.on = (type: string, cb: (event: unknown) => void) => {
        const key = `${p.id}:${type}`;
        const list = pageNodeChangeListeners.get(key) ?? [];
        list.push(cb);
        pageNodeChangeListeners.set(key, list);
      };
      p.off = (type: string, cb: (event: unknown) => void) => {
        const key = `${p.id}:${type}`;
        const list = pageNodeChangeListeners.get(key) ?? [];
        pageNodeChangeListeners.set(
          key,
          list.filter((fn) => fn !== cb),
        );
      };
      doc.appendChild(p);
    }

    frameA = makeNode(
      {
        id: '10:1',
        name: 'Checkout Card',
        type: 'FRAME',
        x: 100,
        y: 200,
        width: 320,
        height: 480,
        absoluteBoundingBox: { x: 100, y: 200, width: 320, height: 480 },
      },
      registry,
    );
    frameB = makeNode(
      {
        id: '20:1',
        name: 'Receipt Modal',
        type: 'FRAME',
        x: 50,
        y: 80,
        width: 240,
        height: 300,
        absoluteBoundingBox: { x: 50, y: 80, width: 240, height: 300 },
      },
      registry,
    );
    page1.appendChild(frameA);
    page2.appendChild(frameB);

    const mockFigma = {
      fileKey: 'file-key-1',
      root: doc,
      currentPage: page1,
      ui: {
        postMessage: vi.fn((msg: unknown) => {
          expect(MainToUiMessage.safeParse(msg).success).toBe(true);
          posted.push(msg);
        }),
        onmessage: null,
        resize: vi.fn(),
      },
      createFrame: vi.fn(() => {
        seq += 1;
        return makeNode({ id: `m:${seq}`, name: 'Frame', type: 'FRAME' }, registry);
      }),
      createNodeFromSvg: vi.fn(() => {
        seq += 1;
        return makeNode({ id: `svg:${seq}`, name: 'Vector', type: 'FRAME' }, registry);
      }),
      getNodeByIdAsync: vi.fn(async (id: string) => registry.get(id) ?? null),
      on: vi.fn((event: string, cb: () => void) => {
        const list = figmaListeners.get(event) ?? [];
        list.push(cb);
        figmaListeners.set(event, list);
      }),
      off: vi.fn((event: string, cb: () => void) => {
        const list = figmaListeners.get(event) ?? [];
        figmaListeners.set(
          event,
          list.filter((fn) => fn !== cb),
        );
      }),
    };

    vi.stubGlobal('figma', mockFigma);
  });

  afterEach(() => {
    resetSelectionSubscription();
    resetPageMarkerTracking();
    resetFileInfoState();
    vi.unstubAllGlobals();
  });

  it('creates a top-right sibling marker without mutating the frame, deduplicates on re-sync, and stacks multiple decisions', async () => {
    await processUiMessage({
      type: 'marker:sync',
      decisionId: 'dec-1',
      title: 'Use sticky bottom CTA',
      fileKey: 'file-key-1',
      links: [{ nodeId: '10:1', pageId: '0:1' }],
    });

    // Target frame children remain untouched (marker is a sibling on page1).
    expect(frameA.children).toHaveLength(0);
    const markers = page1.children.filter((c) => c.getPluginData(MARKER_FLAG_KEY) === '1');
    expect(markers).toHaveLength(1);

    const m1 = markers[0];
    expect(m1?.name).toBe('Motiv · Use sticky bottom CTA');
    expect(m1?.width).toBe(24);
    expect(m1?.height).toBe(24);
    expect(m1?.x).toBe(100 + 320 - 24);
    expect(m1?.y).toBe(200 - 24 - 6);
    expect(m1?.getPluginData(MARKER_DECISION_ID_KEY)).toBe('dec-1');
    expect(m1?.getPluginData(MARKER_FRAME_ID_KEY)).toBe('10:1');
    expect(m1?.getPluginData(MARKER_FILE_KEY)).toBe('file-key-1');
    expect(m1?.relaunchData).toEqual({ open: '' });
    expect(m1?.children).toHaveLength(1);

    // Re-syncing the same decision updates the title in place without creating duplicates.
    await processUiMessage({
      type: 'marker:sync',
      decisionId: 'dec-1',
      title: 'Updated sticky CTA title',
      fileKey: 'file-key-1',
      links: [{ nodeId: '10:1', pageId: '0:1' }],
    });
    expect(page1.children.filter((c) => c.getPluginData(MARKER_FLAG_KEY) === '1')).toHaveLength(1);
    expect(m1?.name).toBe('Motiv · Updated sticky CTA title');

    // A second decision on the same frame gets its own marker stacked 30px left of the first.
    await processUiMessage({
      type: 'marker:sync',
      decisionId: 'dec-2',
      title: 'Increase card border contrast',
      fileKey: 'file-key-1',
      links: [{ nodeId: '10:1', pageId: '0:1' }],
    });
    const stacked = page1.children.filter((c) => c.getPluginData(MARKER_FLAG_KEY) === '1');
    expect(stacked).toHaveLength(2);
    expect(stacked[0]?.x).toBe(100 + 320 - 24);
    expect(stacked[1]?.x).toBe(100 + 320 - 24 - 30);
    expect(stacked[1]?.y).toBe(200 - 24 - 6);
  });

  it('tracks frame moves/resizes via nodechange, preserves association on rename, excludes markers from frame selection, and emits marker:selected', async () => {
    await processUiMessage({ type: 'selection:subscribe' });
    await processUiMessage({
      type: 'marker:sync',
      decisionId: 'dec-1',
      title: 'Keep header compact',
      fileKey: 'file-key-1',
      links: [{ nodeId: '10:1', pageId: '0:1' }],
    });

    const marker = page1.children.find((c) => c.getPluginData(MARKER_FLAG_KEY) === '1');
    expect(marker).toBeTruthy();

    // Moving, resizing, and renaming the frame keeps the marker attached and positioned.
    frameA.name = 'Checkout Card v2';
    frameA.x = 400;
    frameA.y = 500;
    frameA.width = 480;
    frameA.absoluteBoundingBox = { x: 400, y: 500, width: 480, height: 480 };

    const nodeChangeCbs = pageNodeChangeListeners.get('0:1:nodechange') ?? [];
    expect(nodeChangeCbs.length).toBeGreaterThan(0);
    for (const cb of nodeChangeCbs) {
      cb({
        nodeChanges: [{ type: 'PROPERTY_CHANGE', id: '10:1', properties: ['x', 'y', 'width'] }],
      });
    }
    await vi.waitFor(() => {
      expect(marker?.x).toBe(400 + 480 - 24);
      expect(marker?.y).toBe(500 - 24 - 6);
    });

    // Marker is excluded from frames:list.
    posted.length = 0;
    await processUiMessage({ type: 'frames:list' });
    expect(posted).toContainEqual({
      type: 'frames:list',
      frames: [
        {
          nodeId: '10:1',
          nodeName: 'Checkout Card v2',
          nodeType: 'FRAME',
          pageId: '0:1',
          pageName: 'Flows',
        },
        {
          nodeId: '20:1',
          nodeName: 'Receipt Modal',
          nodeType: 'FRAME',
          pageId: '0:2',
          pageName: 'Archive',
        },
      ],
    });

    // Selecting the marker (or its inner SVG vector) emits marker:selected and empty frame selection.
    posted.length = 0;
    const innerIcon = marker?.children[0];
    expect(innerIcon).toBeTruthy();
    page1.selection = innerIcon ? [innerIcon] : [];
    for (const cb of figmaListeners.get('selectionchange') ?? []) {
      cb();
    }
    await vi.waitFor(() => {
      expect(posted).toContainEqual({ type: 'selection:changed', nodes: [] });
      expect(posted).toContainEqual({
        type: 'marker:selected',
        decisionId: 'dec-1',
        frameNodeId: '10:1',
        frameName: 'Checkout Card v2',
      });
    });
  });

  it('cleans up markers on decision delete across pages, unlinked frames, and deleted frames', async () => {
    await processUiMessage({
      type: 'marker:sync',
      decisionId: 'dec-multi',
      title: 'Cross-page decision',
      fileKey: 'file-key-1',
      links: [
        { nodeId: '10:1', pageId: '0:1' },
        { nodeId: '20:1', pageId: '0:2' },
      ],
    });
    expect(page1.children.filter((c) => c.getPluginData(MARKER_FLAG_KEY) === '1')).toHaveLength(1);
    expect(page2.children.filter((c) => c.getPluginData(MARKER_FLAG_KEY) === '1')).toHaveLength(1);

    // Deleting the decision removes markers on every page.
    await processUiMessage({ type: 'marker:remove', decisionId: 'dec-multi' });
    expect(page1.children.filter((c) => c.getPluginData(MARKER_FLAG_KEY) === '1')).toHaveLength(0);
    expect(page2.children.filter((c) => c.getPluginData(MARKER_FLAG_KEY) === '1')).toHaveLength(0);

    // Deleting a frame cleans up orphaned canvas markers during reconciliation.
    await processUiMessage({
      type: 'marker:sync',
      decisionId: 'dec-orphan',
      title: 'Frame will be deleted',
      fileKey: 'file-key-1',
      links: [{ nodeId: '10:1', pageId: '0:1' }],
    });
    expect(page1.children.filter((c) => c.getPluginData(MARKER_FLAG_KEY) === '1')).toHaveLength(1);

    frameA.remove();
    await processUiMessage({ type: 'marker:reconcile' });
    expect(page1.children.filter((c) => c.getPluginData(MARKER_FLAG_KEY) === '1')).toHaveLength(0);
  });
});

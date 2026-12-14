// marker-node.ts – Motiv canvas marker node construction, metadata storage, and bounding-box helpers.
// A-02: main thread owns Figma canvas nodes; uses pluginData and setRelaunchData for persistence.

export const MARKER_FLAG_KEY = 'motiv:marker';
export const MARKER_DECISION_ID_KEY = 'motiv:decisionId';
export const MARKER_FRAME_ID_KEY = 'motiv:frameNodeId';
export const MARKER_FILE_KEY = 'motiv:fileKey';

export const MARKER_SIZE = 24;
export const MARKER_GAP = 6;
export const MARKER_OFFSET_Y = 6;
const MARKER_ICON_SIZE = 16;
const MAX_MARKER_TITLE_CHARS = 48;

const MOTIV_MARKER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="16 11 76 76" fill="none"><path d="M31.5 29.5H53.8A2.8 2.8 0 0 1 56.6 32.3V40.2A3.4 3.4 0 0 0 60 43.6H66.2A2.8 2.8 0 0 1 69 46.4V68.6A9.8 9.8 0 0 1 59.2 78.4H31.5A9.8 9.8 0 0 1 21.7 68.6V39.3A9.8 9.8 0 0 1 31.5 29.5Z" stroke="#1b1c4b" stroke-width="6.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M35.4 45.4H43.6" stroke="#1b1c4b" stroke-width="6.3" stroke-linecap="round"/><path d="M35.6 58.6L43.5 64.8L54.4 53.7" stroke="#3b3fa8" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M67.4 28.8L70.4 19.2M75.6 32.0L81.9 25.3M78.9 39.6L86.4 36.8" stroke="#3b3fa8" stroke-width="5.5" stroke-linecap="round"/></svg>`;

export type MarkerMetadata = {
  decisionId: string;
  frameNodeId: string;
};

export type NodeRect = { x: number; y: number; width: number; height: number };

export function formatMarkerName(title: string): string {
  const trimmed = title.trim();
  const clipped =
    trimmed.length > MAX_MARKER_TITLE_CHARS
      ? `${trimmed.slice(0, MAX_MARKER_TITLE_CHARS - 1)}…`
      : trimmed;
  return `Motiv · ${clipped}`;
}

export function safeGetPluginData(node: BaseNode, key: string): string {
  return typeof node.getPluginData === 'function' ? node.getPluginData(key) : '';
}

/** Walk up from any selected node to find its enclosing Motiv marker node, if any. */
export function findMotivMarkerAncestor(node: BaseNode): SceneNode | null {
  let current: BaseNode | null = node;
  while (current !== null && current.type !== 'PAGE' && current.type !== 'DOCUMENT') {
    if (safeGetPluginData(current, MARKER_FLAG_KEY) === '1') {
      return current as SceneNode;
    }
    current = current.parent;
  }
  return null;
}

/** True when the node is (or sits inside) a Motiv decision marker. */
export function isMotivMarkerNode(node: BaseNode): boolean {
  return findMotivMarkerAncestor(node) !== null;
}

/** Read decision and frame identifiers stored in pluginData on a Motiv marker. */
export function readMarkerMetadata(marker: BaseNode): MarkerMetadata | null {
  if (safeGetPluginData(marker, MARKER_FLAG_KEY) !== '1') {
    return null;
  }
  const decisionId = safeGetPluginData(marker, MARKER_DECISION_ID_KEY);
  const frameNodeId = safeGetPluginData(marker, MARKER_FRAME_ID_KEY);
  if (decisionId.length === 0 || frameNodeId.length === 0) {
    return null;
  }
  return { decisionId, frameNodeId };
}

export function readNodeRect(node: BaseNode): NodeRect | null {
  const candidate = node as SceneNode & {
    absoluteBoundingBox?: NodeRect | null;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  };
  if (candidate.absoluteBoundingBox) {
    return candidate.absoluteBoundingBox;
  }
  if (
    typeof candidate.x === 'number' &&
    typeof candidate.y === 'number' &&
    typeof candidate.width === 'number' &&
    typeof candidate.height === 'number'
  ) {
    return { x: candidate.x, y: candidate.y, width: candidate.width, height: candidate.height };
  }
  return null;
}

export function createMarkerNode(options: {
  page: PageNode;
  decisionId: string;
  frameNodeId: string;
  fileKey: string;
  title: string;
}): FrameNode {
  const badge = figma.createFrame();
  badge.name = formatMarkerName(options.title);
  badge.resize(MARKER_SIZE, MARKER_SIZE);
  badge.cornerRadius = 6;
  badge.clipsContent = false;
  badge.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
  badge.strokes = [{ type: 'SOLID', color: { r: 0.706, g: 0.71, b: 0.894 } }];
  badge.strokeWeight = 1;
  badge.effects = [
    {
      type: 'DROP_SHADOW',
      color: { r: 0.063, g: 0.078, b: 0.137, a: 0.14 },
      offset: { x: 0, y: 1 },
      radius: 4,
      spread: 0,
      visible: true,
      blendMode: 'NORMAL',
    },
  ];
  badge.expanded = false;

  if (typeof figma.createNodeFromSvg === 'function') {
    const icon = figma.createNodeFromSvg(MOTIV_MARKER_SVG);
    icon.name = 'Motiv icon';
    icon.resize(MARKER_ICON_SIZE, MARKER_ICON_SIZE);
    const inset = (MARKER_SIZE - MARKER_ICON_SIZE) / 2;
    icon.x = inset;
    icon.y = inset;
    icon.locked = true;
    badge.appendChild(icon);
  }

  badge.setPluginData(MARKER_FLAG_KEY, '1');
  badge.setPluginData(MARKER_DECISION_ID_KEY, options.decisionId);
  badge.setPluginData(MARKER_FRAME_ID_KEY, options.frameNodeId);
  badge.setPluginData(MARKER_FILE_KEY, options.fileKey);

  if (typeof badge.setRelaunchData === 'function') {
    badge.setRelaunchData({ open: '' });
  }

  options.page.appendChild(badge);
  return badge;
}

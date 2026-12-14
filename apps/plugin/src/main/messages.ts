// messages.ts – dispatcher for all UI -> main thread messages.
// A-01, N-20, PRD 7.2: parse every incoming message with Zod and validate every outgoing message.

import { MainToUiMessage, UiToMainMessage, type MainToUi } from '@ddl/shared';
import {
  attachPageMarkerTracking,
  reconcilePageMarkers,
  removeDecisionMarkers,
  syncDecisionMarkers,
} from './markers.js';
import { navigateToLinkedNode } from './navigation.js';
import {
  emitSelectedMarkerIfAny,
  readAvailableFrames,
  readCurrentSelection,
  subscribeToSelectionChanges,
} from './selection.js';
import { readStorageValue, writeStorageValue } from './storage.js';

const FILE_KEY_STORAGE_KEY = 'ddl:fileKey';
const FILE_PLUGIN_DATA_KEY = 'ddl:fileId';
const PLUGIN_HEIGHT = 560;

let lastSentFileName: string | null = null;

function generateUuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// A5 fallback: use figma.fileKey when readable, otherwise persist a per-document UUID in
// figma.root pluginData so separate draft files never collide.
async function resolveFileKey(): Promise<string> {
  if (typeof figma.fileKey === 'string' && figma.fileKey.length > 0) {
    return figma.fileKey;
  }
  if (
    typeof figma.root.getPluginData === 'function' &&
    typeof figma.root.setPluginData === 'function'
  ) {
    const docId = figma.root.getPluginData(FILE_PLUGIN_DATA_KEY);
    if (docId.length > 0) {
      return docId;
    }
    const fallbackId = generateUuid();
    figma.root.setPluginData(FILE_PLUGIN_DATA_KEY, fallbackId);
    return fallbackId;
  }
  const stored: unknown = await figma.clientStorage.getAsync(FILE_KEY_STORAGE_KEY);
  if (typeof stored === 'string' && stored.length > 0) {
    return stored;
  }
  const fallbackId = generateUuid();
  await figma.clientStorage.setAsync(FILE_KEY_STORAGE_KEY, fallbackId);
  return fallbackId;
}

function postToUi(message: MainToUi): void {
  figma.ui.postMessage(MainToUiMessage.parse(message));
}

async function sendCurrentFileInfo(): Promise<void> {
  const fileKey = await resolveFileKey();
  const fileName = figma.root.name;
  lastSentFileName = fileName;
  postToUi({
    type: 'file:info',
    fileKey,
    fileName,
  });
}

function checkFileNameChange(): void {
  if (lastSentFileName !== null && figma.root.name !== lastSentFileName) {
    void sendCurrentFileInfo();
  }
}

export function resetFileInfoState(): void {
  lastSentFileName = null;
}

/** Validate and dispatch a UI -> main message asynchronously. Returns false for invalid payloads. */
export async function processUiMessage(raw: unknown): Promise<boolean> {
  const parsed = UiToMainMessage.safeParse(raw);
  if (!parsed.success) {
    return false;
  }

  const msg = parsed.data;
  switch (msg.type) {
    case 'selection:subscribe':
      subscribeToSelectionChanges(postToUi, checkFileNameChange, () => {
        attachPageMarkerTracking(figma.currentPage);
        void reconcilePageMarkers(figma.currentPage);
      });
      attachPageMarkerTracking(figma.currentPage);
      postToUi({
        type: 'selection:changed',
        nodes: readCurrentSelection(),
      });
      await emitSelectedMarkerIfAny(postToUi);
      return true;

    case 'file:info': {
      await sendCurrentFileInfo();
      return true;
    }

    case 'frames:list': {
      const frames = await readAvailableFrames();
      postToUi({
        type: 'frames:list',
        frames,
      });
      return true;
    }

    case 'link:navigate': {
      const result = await navigateToLinkedNode(msg);
      postToUi(result);
      return true;
    }

    case 'storage:get': {
      const result = await readStorageValue(msg.key);
      postToUi(result);
      return true;
    }

    case 'storage:set':
      await writeStorageValue(msg.key, msg.value);
      return true;

    case 'open:external':
      if (/^https?:\/\//.test(msg.url) && typeof figma.openExternal === 'function') {
        figma.openExternal(msg.url);
      }
      return true;

    case 'ui:resize':
      // UI-1: resize within 320..560px range enforced by UiToMainMessage.
      figma.ui.resize(msg.width, PLUGIN_HEIGHT);
      return true;

    case 'marker:sync':
      await syncDecisionMarkers({
        decisionId: msg.decisionId,
        title: msg.title,
        fileKey: msg.fileKey,
        links: msg.links,
      });
      return true;

    case 'marker:remove':
      await removeDecisionMarkers(msg.decisionId);
      return true;

    case 'marker:reconcile':
      attachPageMarkerTracking(figma.currentPage);
      await reconcilePageMarkers(figma.currentPage);
      return true;
  }
}

/** Synchronous entry point for figma.ui.onmessage that drops invalid messages immediately. */
export function handleUiMessage(raw: unknown): boolean {
  const parsed = UiToMainMessage.safeParse(raw);
  if (!parsed.success) {
    return false;
  }
  void processUiMessage(parsed.data);
  return true;
}

export function registerMessageHandler(): void {
  figma.ui.onmessage = (raw: unknown) => {
    handleUiMessage(raw);
  };
}

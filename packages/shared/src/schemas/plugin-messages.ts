import { z } from 'zod';
import { FrameNodeType } from './decision.js';

const FigmaFrameNodeSchema = z.object({
  nodeId: z.string().min(1),
  nodeName: z.string(),
  nodeType: FrameNodeType,
  pageId: z.string().min(1),
  pageName: z.string(),
});

const MarkerLinkTargetSchema = z.object({
  nodeId: z.string().min(1),
  pageId: z.string().min(1),
});

// A-01, N-20, PRD 7.2: shared discriminated unions for plugin <-> UI messages.
export const UiToMainMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('selection:subscribe') }),
  z.object({ type: z.literal('file:info') }),
  z.object({ type: z.literal('frames:list') }),
  z.object({
    type: z.literal('link:navigate'),
    pageId: z.string().min(1),
    nodeId: z.string().min(1),
  }),
  z.object({ type: z.literal('storage:get'), key: z.string().min(1) }),
  z.object({ type: z.literal('storage:set'), key: z.string().min(1), value: z.unknown() }),
  z.object({
    type: z.literal('open:external'),
    url: z
      .string()
      .url()
      .refine((u) => /^https?:\/\//.test(u), 'Only http and https URLs are allowed'),
  }),
  // UI-1: allow the UI to resize the plugin window within the allowed range.
  z.object({
    type: z.literal('ui:resize'),
    width: z.number().int().min(320).max(560),
  }),
  // Canvas decision markers: sync, remove, and reconcile visual markers attached to frames.
  z.object({
    type: z.literal('marker:sync'),
    decisionId: z.string().min(1),
    title: z.string().trim().min(1).max(120),
    fileKey: z.string().min(1),
    links: z.array(MarkerLinkTargetSchema).max(20),
  }),
  z.object({
    type: z.literal('marker:remove'),
    decisionId: z.string().min(1),
  }),
  z.object({ type: z.literal('marker:reconcile') }),
]);

export const MainToUiMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('selection:changed'),
    nodes: z.array(FigmaFrameNodeSchema),
  }),
  z.object({
    type: z.literal('frames:list'),
    frames: z.array(FigmaFrameNodeSchema),
  }),
  z.object({
    type: z.literal('file:info'),
    fileKey: z.string().nullable(),
    fileName: z.string(),
  }),
  z.object({
    type: z.literal('navigate:result'),
    result: z.enum(['ok', 'missing']),
  }),
  z.object({
    type: z.literal('storage:value'),
    key: z.string().min(1),
    value: z.unknown(),
  }),
  z.object({
    type: z.literal('marker:selected'),
    decisionId: z.string().min(1),
    frameNodeId: z.string().min(1),
    frameName: z.string().nullable(),
  }),
]);

export type UiToMain = z.infer<typeof UiToMainMessage>;
export type MainToUi = z.infer<typeof MainToUiMessage>;

// decision-form-screen.tsx – create/edit decision linked to specific Figma frame(s) (DEC-1..4, STA-1..2,5, EDT-1, BIL-1).

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  DecisionCreate,
  DecisionUpdate,
  FigmaLinkInput,
  FrameNodeType,
  type DecisionStatus,
  type EvidenceLink,
} from '@ddl/shared';
import { useRouter } from '../App.js';
import { formatApiError } from '../api/client.js';
import type { FigmaLinkItem, SelectionNodeItem } from '../api/decision-types.js';
import {
  addDecisionLinks,
  createDecision,
  getDecision,
  relinkFigmaLink,
  removeFigmaLink,
  toCreatePayload,
  toUpdatePayload,
  updateDecision,
} from '../api/decisions.js';
import {
  DecisionStatusFields,
  type EditableFrameLink,
} from '../components/decision-status-fields.js';
import {
  DecisionTextFields,
  INITIAL_TEXT_VALUES,
  type TextFieldKey,
} from '../components/decision-text-fields.js';
import { ErrorBanner } from '../components/error-banner.js';
import { EvidenceLinksEditor } from '../components/evidence-links-editor.js';
import { Spinner } from '../components/spinner.js';
import { ChevronLeftIcon } from '../components/ui-icons.js';
import { useAuth } from '../hooks/use-auth.js';
import { useDecisionDraft, type DecisionDraftData } from '../hooks/use-decision-draft.js';
import { useFigmaFile } from '../hooks/use-figma-file.js';
import { sendToMain } from '../plugin-bridge.js';

type Props =
  | {
      mode: 'create';
      isFirstDecision?: boolean;
      decisionId?: undefined;
    }
  | {
      mode: 'edit';
      decisionId: string;
      isFirstDecision?: undefined;
    };

function toFigmaLinks(fileKey: string, nodes: SelectionNodeItem[]): EditableFrameLink[] {
  const result: EditableFrameLink[] = [];
  const seen = new Set<string>();
  for (const n of nodes) {
    if (result.length >= 20) break;
    if (seen.has(n.nodeId)) continue;
    seen.add(n.nodeId);
    result.push({
      fileKey,
      pageId: n.pageId,
      nodeId: n.nodeId,
      nodeName: n.nodeName.slice(0, 200),
      nodeType: n.nodeType,
    });
  }
  return result;
}

function toEditableLinks(items: FigmaLinkItem[]): EditableFrameLink[] {
  const result: EditableFrameLink[] = [];
  for (const item of items) {
    const parsedType = FrameNodeType.safeParse(item.nodeType);
    result.push({
      existingLinkId: item.id,
      fileKey: item.fileKey,
      pageId: item.pageId,
      nodeId: item.nodeId,
      nodeName: item.nodeName,
      nodeType: parsedType.success ? parsedType.data : 'FRAME',
    });
  }
  return result;
}

async function syncEditedFrameLinks(options: {
  decisionId: string;
  originalLinks: FigmaLinkItem[];
  nextLinks: EditableFrameLink[];
  token: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const originalById = new Map(options.originalLinks.map((l) => [l.id, l]));
  const keptIds = new Set<string>();

  const toRelink: Array<{ linkId: string; payload: FigmaLinkInput }> = [];
  const toAdd: FigmaLinkInput[] = [];

  for (const row of options.nextLinks) {
    const payload: FigmaLinkInput = {
      fileKey: row.fileKey,
      pageId: row.pageId,
      nodeId: row.nodeId,
      nodeName: row.nodeName,
      nodeType: row.nodeType,
    };
    if (row.existingLinkId) {
      keptIds.add(row.existingLinkId);
      const prev = originalById.get(row.existingLinkId);
      if (
        prev &&
        (prev.fileKey !== payload.fileKey ||
          prev.pageId !== payload.pageId ||
          prev.nodeId !== payload.nodeId ||
          prev.nodeName !== payload.nodeName ||
          prev.nodeType !== payload.nodeType)
      ) {
        toRelink.push({ linkId: row.existingLinkId, payload });
      }
    } else {
      toAdd.push(payload);
    }
  }

  const toRemoveIds = options.originalLinks.filter((l) => !keptIds.has(l.id)).map((l) => l.id);

  // Add and relink before removing any extra links so a decision never drops to 0 links.
  if (toAdd.length > 0) {
    const addRes = await addDecisionLinks(options.decisionId, toAdd, options.token);
    if (!addRes.ok) {
      return { ok: false, error: formatApiError(addRes) };
    }
  }
  for (const item of toRelink) {
    const relinkRes = await relinkFigmaLink(item.linkId, item.payload, options.token);
    if (!relinkRes.ok) {
      return { ok: false, error: formatApiError(relinkRes) };
    }
  }
  for (const linkId of toRemoveIds) {
    const removeRes = await removeFigmaLink(linkId, options.token);
    if (!removeRes.ok) {
      return { ok: false, error: formatApiError(removeRes) };
    }
  }
  return { ok: true };
}

export function DecisionFormScreen(props: Props) {
  const { token, userId } = useAuth();
  const { fileKey, selectedNodes, ensureWorkspace, markFileHasDecisions } = useFigmaFile();
  const { navigate } = useRouter();
  const isCreate = props.mode === 'create';

  const [loading, setLoading] = useState(!isCreate);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [originalStatus, setOriginalStatus] = useState<DecisionStatus>('PROPOSED');
  const [originalLinks, setOriginalLinks] = useState<FigmaLinkItem[]>([]);

  const [title, setTitle] = useState('');
  const [textValues, setTextValues] = useState<Record<TextFieldKey, string>>(INITIAL_TEXT_VALUES);
  const [status, setStatus] = useState<DecisionStatus>('PROPOSED');
  const [statusReason, setStatusReason] = useState('');
  const [decidedAtDate, setDecidedAtDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evidenceLinks, setEvidenceLinks] = useState<EvidenceLink[]>([]);
  const [links, setLinks] = useState<EditableFrameLink[]>([]);

  const selectionSig = selectedNodes.map((n) => n.nodeId).join(',');
  const selectionSigRef = useRef(selectionSig);
  selectionSigRef.current = selectionSig;
  const syncedSelectionSigRef = useRef<string | null>(null);

  const handleRestoreDraft = useCallback(
    (d: DecisionDraftData) => {
      syncedSelectionSigRef.current = selectionSigRef.current;
      setTitle(d.title);
      setTextValues({
        context: d.context,
        decisionMade: d.decisionMade,
        rationale: d.rationale,
        alternatives: d.alternatives,
        rejectionReason: d.rejectionReason,
        evidence: d.evidence,
        constraints: d.constraints,
      });
      setStatus(d.status);
      setDecidedAtDate(d.decidedAtDate);
      setEvidenceLinks(d.evidenceLinks);
      const validDraftLinks = d.links.filter(
        (l) => FigmaLinkInput.safeParse(l).success && (!fileKey || l.fileKey === fileKey),
      );
      setLinks(validDraftLinks);
    },
    [fileKey],
  );

  const { draftLoaded, draftRestored, saveDraft, clearDraft } = useDecisionDraft({
    enabled: isCreate,
    userId,
    fileKey,
    onRestore: handleRestoreDraft,
  });

  const handleAttachNodes = useCallback(
    (nodes: SelectionNodeItem[]) => {
      if (!fileKey || nodes.length === 0) return;
      setFieldErrors((prev) => {
        if (!prev['links']) return prev;
        const next = { ...prev };
        delete next['links'];
        return next;
      });
      setLinks((prev) => {
        const next = [...prev];
        const existing = new Set(prev.map((l) => `${l.fileKey}\0${l.nodeId}`));
        for (const n of nodes) {
          if (next.length >= 20) break;
          const key = `${fileKey}\0${n.nodeId}`;
          if (existing.has(key)) continue;
          existing.add(key);
          next.push({
            fileKey,
            pageId: n.pageId,
            nodeId: n.nodeId,
            nodeName: n.nodeName.slice(0, 200),
            nodeType: n.nodeType,
          });
        }
        return next;
      });
    },
    [fileKey],
  );

  // Automatically link frames selected on the Figma canvas while creating a decision.
  useEffect(() => {
    if (!isCreate || !draftLoaded || !fileKey) return;
    if (syncedSelectionSigRef.current === selectionSig) return;
    syncedSelectionSigRef.current = selectionSig;
    if (selectedNodes.length > 0) {
      handleAttachNodes(selectedNodes);
    }
  }, [isCreate, draftLoaded, fileKey, selectionSig, selectedNodes, handleAttachNodes]);

  useEffect(() => {
    if (!isCreate || !draftLoaded) return;
    if (
      title.length > 0 ||
      evidenceLinks.length > 0 ||
      links.length > 0 ||
      Object.values(textValues).some((v) => v.length > 0)
    ) {
      const plainLinks: FigmaLinkInput[] = links.map(
        ({ existingLinkId: _ignored, ...rest }) => rest,
      );
      saveDraft({ title, ...textValues, status, decidedAtDate, evidenceLinks, links: plainLinks });
    }
  }, [
    isCreate,
    draftLoaded,
    title,
    textValues,
    status,
    decidedAtDate,
    evidenceLinks,
    links,
    saveDraft,
  ]);

  useEffect(() => {
    if (token === null || props.mode !== 'edit') return;

    setLoading(true);
    void getDecision(props.decisionId, token).then((res) => {
      setLoading(false);
      if (!res.ok) {
        setLoadError(res.code === 'NOT_FOUND' ? 'Decision no longer exists.' : formatApiError(res));
        return;
      }
      const d = res.data;
      setOriginalStatus(d.status);
      setOriginalLinks(d.links);
      setLinks(toEditableLinks(d.links));
      setTitle(d.title);
      setStatus(d.status);
      setDecidedAtDate(d.decidedAt.slice(0, 10));
      setEvidenceLinks(Array.isArray(d.evidenceLinks) ? d.evidenceLinks : []);
      setTextValues({
        context: d.context ?? '',
        decisionMade: d.decisionMade ?? '',
        rationale: d.rationale ?? '',
        alternatives: d.alternatives ?? '',
        rejectionReason: d.rejectionReason ?? '',
        evidence: d.evidence ?? '',
        constraints: d.constraints ?? '',
      });
    });
  }, [token, props.mode, props.decisionId]);

  const needsStatusReason =
    !isCreate && status !== originalStatus && (status === 'REVISITED' || status === 'SUPERSEDED');

  const handleReplaceLink = useCallback(
    (targetNodeId: string, replacement: SelectionNodeItem) => {
      if (!fileKey) return;
      setLinks((prev) => {
        if (prev.some((l) => l.nodeId === replacement.nodeId && l.nodeId !== targetNodeId)) {
          return prev;
        }
        return prev.map((l) =>
          l.nodeId === targetNodeId
            ? {
                existingLinkId: l.existingLinkId,
                fileKey,
                pageId: replacement.pageId,
                nodeId: replacement.nodeId,
                nodeName: replacement.nodeName.slice(0, 200),
                nodeType: replacement.nodeType,
              }
            : l,
        );
      });
    },
    [fileKey],
  );

  const handleDiscardDraft = () => {
    clearDraft();
    setTitle('');
    setTextValues(INITIAL_TEXT_VALUES);
    setStatus('PROPOSED');
    setEvidenceLinks([]);
    setLinks(fileKey && selectedNodes.length > 0 ? toFigmaLinks(fileKey, selectedNodes) : []);
  };

  const submitForm = async (e: FormEvent) => {
    e.preventDefault();
    if (token === null || submitting) return;
    setFormError(null);
    setFieldErrors({});

    if (needsStatusReason && statusReason.trim().length < 5) {
      return setFieldErrors({ statusReason: 'Enter a reason of at least 5 characters.' });
    }
    if (links.length === 0) {
      return setFieldErrors({ links: 'Select at least one frame from this Figma file.' });
    }

    const plainLinks: FigmaLinkInput[] = links.map(({ existingLinkId: _ignored, ...rest }) => rest);
    const values = {
      title,
      ...textValues,
      status,
      decidedAtDate,
      evidenceLinks,
      links: plainLinks,
      statusReason,
    };
    const parsed = isCreate
      ? DecisionCreate.safeParse(toCreatePayload(values))
      : DecisionUpdate.safeParse(toUpdatePayload(values, needsStatusReason));
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return setFieldErrors({
        [String(first?.path[0] ?? 'title')]: first?.message ?? 'Invalid input',
      });
    }

    setSubmitting(true);
    if (props.mode === 'create') {
      const ws = await ensureWorkspace();
      if (!ws.ok) {
        setSubmitting(false);
        setFormError(ws.error);
        return;
      }
      const res = await createDecision(ws.workspaceId, parsed.data as DecisionCreate, token);
      setSubmitting(false);
      if (!res.ok) {
        if (res.code === 'VALIDATION' && res.fields) setFieldErrors(res.fields);
        else setFormError(formatApiError(res));
        return;
      }
      clearDraft();
      markFileHasDecisions();
      if (fileKey) {
        sendToMain({
          type: 'marker:sync',
          decisionId: res.data.id,
          title: res.data.title,
          fileKey,
          links: res.data.links.map((l) => ({ nodeId: l.nodeId, pageId: l.pageId })),
        });
      }
      if (props.isFirstDecision) {
        navigate({ name: 'decision-list' });
        return;
      }
      navigate({ name: 'decision-detail', decisionId: res.data.id });
      return;
    }

    const linkSync = await syncEditedFrameLinks({
      decisionId: props.decisionId,
      originalLinks,
      nextLinks: links,
      token,
    });
    if (!linkSync.ok) {
      setSubmitting(false);
      setFormError(linkSync.error);
      return;
    }

    const res = await updateDecision(props.decisionId, parsed.data as DecisionUpdate, token);
    setSubmitting(false);
    if (!res.ok) {
      if (res.code === 'VALIDATION' && res.fields) setFieldErrors(res.fields);
      else setFormError(formatApiError(res));
      return;
    }
    if (fileKey) {
      sendToMain({
        type: 'marker:sync',
        decisionId: res.data.id,
        title: res.data.title,
        fileKey,
        links: plainLinks.map((l) => ({ nodeId: l.nodeId, pageId: l.pageId })),
      });
    }
    navigate({ name: 'decision-detail', decisionId: res.data.id });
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

  if (loadError !== null) {
    return (
      <main className="plugin-shell">
        <div className="plugin-centered">
          <ErrorBanner message={loadError} />
          <button
            type="button"
            className="plugin-btn-secondary"
            onClick={() => navigate({ name: 'decision-list' })}
          >
            Back to log
          </button>
        </div>
      </main>
    );
  }

  let backTarget:
    | { readonly name: 'decision-detail'; readonly decisionId: string }
    | { readonly name: 'first-decision' }
    | { readonly name: 'decision-list' } = { name: 'decision-list' };
  if (props.mode === 'edit') {
    backTarget = { name: 'decision-detail', decisionId: props.decisionId };
  } else if (props.isFirstDecision) {
    backTarget = { name: 'first-decision' };
  }

  return (
    <form className="plugin-shell" onSubmit={(e) => void submitForm(e)}>
      <header className="plugin-header">
        <div className="plugin-header-left">
          <button
            type="button"
            className="plugin-btn-ghost plugin-back-btn"
            onClick={() => navigate(backTarget)}
          >
            <ChevronLeftIcon />
            Back
          </button>
          <h1 className="plugin-title">{isCreate ? 'New decision' : 'Edit decision'}</h1>
        </div>
      </header>

      <section className="plugin-body">
        {formError !== null && <ErrorBanner message={formError} />}
        {isCreate && draftRestored && (
          <div className="plugin-draft-bar">
            <span>Draft restored.</span>
            <button
              type="button"
              className="plugin-btn-ghost-danger plugin-btn-sm"
              onClick={handleDiscardDraft}
            >
              Discard draft
            </button>
          </div>
        )}

        <DecisionStatusFields
          isCreate={isCreate}
          originalStatus={originalStatus}
          title={title}
          onTitleChange={setTitle}
          status={status}
          onStatusChange={setStatus}
          decidedAtDate={decidedAtDate}
          onDateChange={setDecidedAtDate}
          needsStatusReason={needsStatusReason}
          statusReason={statusReason}
          onStatusReasonChange={setStatusReason}
          fieldErrors={fieldErrors}
          links={links}
          onAttachNodes={handleAttachNodes}
          onReplaceLink={handleReplaceLink}
          onRemoveLink={(nodeId) => setLinks((prev) => prev.filter((l) => l.nodeId !== nodeId))}
        />

        <DecisionTextFields
          values={textValues}
          onChange={(key, val) => setTextValues((prev) => ({ ...prev, [key]: val }))}
        />

        <EvidenceLinksEditor
          items={evidenceLinks}
          onChange={setEvidenceLinks}
          fieldError={fieldErrors['evidenceLinks']}
        />
      </section>

      <footer className="plugin-footer">
        <button
          type="button"
          className="plugin-btn-secondary"
          disabled={submitting}
          onClick={() => navigate(backTarget)}
        >
          Cancel
        </button>
        <button type="submit" className="plugin-btn-primary" disabled={submitting}>
          {submitting ? 'Saving...' : 'Save decision'}
        </button>
      </footer>
    </form>
  );
}

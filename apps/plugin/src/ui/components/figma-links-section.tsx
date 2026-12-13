// figma-links-section.tsx – read-only list of linked Figma frames with click-to-navigate on decision detail (FIG-3, FIG-4, N-28).

import type { FigmaLinkItem } from '../api/decision-types.js';
import { sendToMain } from '../plugin-bridge.js';
import { NodeTypeIcon } from './node-type-icon.js';

type Props = {
  links: FigmaLinkItem[];
  missingLinkIds: Record<string, boolean>;
  onNavigateLink: (link: FigmaLinkItem) => void;
};

export function FigmaLinksSection({ links, missingLinkIds, onNavigateLink }: Props) {
  return (
    <div className="plugin-detail-section">
      <hr className="plugin-divider" />
      <span className="plugin-section-heading">Linked frames ({links.length})</span>

      {links.length === 0 ? (
        <p className="plugin-caption">No frame linked yet. Click Edit to link a frame.</p>
      ) : (
        <div className="plugin-link-list">
          {links.map((link) => {
            const pageLabel = `Page ${link.pageId}`;
            const isMissing = missingLinkIds[link.id] === true;

            return (
              <div key={link.id} className="plugin-link-row">
                <div className="plugin-row-between">
                  <button
                    type="button"
                    className="plugin-item-title-btn plugin-row"
                    style={{ fontSize: 'var(--plugin-typography-font-size-body)', minWidth: 0 }}
                    onClick={() => {
                      onNavigateLink(link);
                      sendToMain({
                        type: 'link:navigate',
                        pageId: link.pageId,
                        nodeId: link.nodeId,
                      });
                    }}
                  >
                    <NodeTypeIcon nodeType={link.nodeType} />
                    <span>{link.nodeName}</span>
                    <span className="plugin-caption">({pageLabel})</span>
                  </button>
                  {isMissing && <span className="plugin-badge-warn">Node not found</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

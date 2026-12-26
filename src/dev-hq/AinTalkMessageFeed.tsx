/**
 * src/dev-hq/AinTalkMessageFeed.tsx
 * ---------------------------------------------------------------------------
 * Modular message feed & inline A2UI 1.0 surface renderer for `/dev` AIN Talk
 * (`UPM-OPS-05`), keeping `AinTalkWidget.tsx` well below the 800-line ceiling.
 */

import React from 'react';
import type { A2uiAgentToRendererMessage } from '../a2ui/index.ts';
import A2uiSurfaceRenderer, {
  type AuthorizedGarmentLookup,
} from '../a2ui/A2uiSurfaceRenderer.tsx';
import type { A2uiActionEvent, A2uiActionResult } from '../a2ui/AtelierCatalog.tsx';
import type { UnifiedChatMessage } from './ainTalkTypes.ts';
import type { DevHqLocale, DevHqSkinMode } from './devHqTypes.ts';
import { getPortraitUrl } from './officeStageAssets.ts';

const EMPTY_GARMENT_MAP: ReadonlyMap<number, AuthorizedGarmentLookup> = new Map();

export interface AinTalkMessageFeedProps {
  readonly messages: ReadonlyArray<UnifiedChatMessage>;
  readonly locale: DevHqLocale;
  readonly skin: DevHqSkinMode;
  readonly sending: boolean;
  /** The reply being written belongs to the room on screen. */
  readonly streamingHere: boolean;
  readonly streamingText: string;
  readonly streamingA2ui: ReadonlyArray<A2uiAgentToRendererMessage>;
  readonly feedEndRef: React.RefObject<HTMLDivElement | null>;
  readonly onFocusActor: (actorId: string) => void;
  readonly onA2uiAction: (
    event: A2uiActionEvent
  ) => Promise<A2uiActionResult | void> | A2uiActionResult | void;
}

const SAFE_IMAGE_ATTACHMENT_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_FILE_ATTACHMENT_RE =
  /^data:(?:application\/pdf|text\/(?:plain|markdown|csv)|application\/json);base64,[A-Za-z0-9+/=]+$/i;

export const AinTalkMessageFeed: React.FC<AinTalkMessageFeedProps> = ({
  messages,
  locale,
  skin,
  sending,
  streamingHere,
  streamingText,
  streamingA2ui,
  feedEndRef,
  onFocusActor,
  onA2uiAction,
}) => {
  const isKo = locale === 'ko';

  return (
    <div className="devhq-aintalk-feed">
      {messages.map((msg) => {
        const safeImgUrl =
          msg.attachmentUrl && SAFE_IMAGE_ATTACHMENT_RE.test(msg.attachmentUrl)
            ? msg.attachmentUrl
            : null;
        const safeFileUrl =
          !safeImgUrl && msg.attachmentUrl && SAFE_FILE_ATTACHMENT_RE.test(msg.attachmentUrl)
            ? msg.attachmentUrl
            : null;
        return (
          <div
            key={msg.key}
            className={`devhq-aintalk-msg ${msg.isMe ? 'is-me' : ''}`}
          >
            {!msg.isMe && (
              <button
                type="button"
                className="devhq-aintalk-avatar-btn"
                title={msg.senderName}
                onClick={() => onFocusActor(msg.senderId)}
              >
                <img
                  src={getPortraitUrl(msg.senderName, skin)}
                  alt={msg.senderName}
                  className="devhq-aintalk-avatar-img"
                />
              </button>
            )}
            <div className="devhq-aintalk-bubble-col">
              {!msg.isMe && (
                <button
                  type="button"
                  className="devhq-aintalk-sender"
                  onClick={() => onFocusActor(msg.senderId)}
                >
                  {msg.senderName}
                  {msg.senderRoleKo ? ` · ${msg.senderRoleKo}` : ''}
                </button>
              )}
              <div className="devhq-aintalk-bubble-row">
                <div className="devhq-aintalk-bubble">
                  <div>{isKo ? msg.bodyKo : msg.bodyEn}</div>
                  {safeImgUrl && (
                    <a href={safeImgUrl} target="_blank" rel="noopener noreferrer">
                      <img
                        src={safeImgUrl}
                        alt={msg.attachmentName || 'attachment'}
                        className="devhq-aintalk-attach-img"
                      />
                    </a>
                  )}
                  {safeFileUrl && (
                    <a
                      href={safeFileUrl}
                      download={msg.attachmentName || 'attachment'}
                      rel="noopener noreferrer"
                      className="devhq-aintalk-attach-file"
                    >
                      📎 {msg.attachmentName || 'attachment'}
                    </a>
                  )}
                </div>
                <span className="devhq-aintalk-time">
                  {msg.isStaged ? <span data-source="staged">{isKo ? '연출' : 'Staged'}</span> : null}
                  {msg.isStaged && msg.timeLabel ? ' · ' : null}
                  {msg.timeLabel}
                </span>
              </div>
            {msg.a2uiMessages && msg.a2uiMessages.length > 0 && (
              <div className="devhq-aintalk-a2ui-wrap" data-devhq-aintalk-a2ui="true">
                <A2uiSurfaceRenderer
                  messages={msg.a2uiMessages}
                  garmentMap={EMPTY_GARMENT_MAP}
                  lang={locale}
                  busy={sending}
                  onAction={onA2uiAction}
                />
              </div>
            )}
              </div>
            </div>
          );
        })}

      {streamingHere && (
        <div className="devhq-aintalk-msg" data-devhq-aintalk-streaming="true">
          <div className="devhq-aintalk-bubble-col">
            <div className="devhq-aintalk-bubble">
              <div className="a2ui-stream-status">
                <span className="a2ui-stream-dot" aria-hidden="true" />
                <span>
                  {streamingText || (isKo ? '응답을 정리하고 있습니다...' : 'Drafting reply...')}
                </span>
              </div>
            </div>
            {streamingA2ui.length > 0 && (
              <div className="devhq-aintalk-a2ui-wrap">
                <A2uiSurfaceRenderer
                  messages={streamingA2ui}
                  garmentMap={EMPTY_GARMENT_MAP}
                  lang={locale}
                  busy
                  onAction={onA2uiAction}
                />
              </div>
            )}
          </div>
        </div>
      )}
      <div ref={feedEndRef} />
    </div>
  );
};

export default AinTalkMessageFeed;

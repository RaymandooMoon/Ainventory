/**
 * src/dev-hq/AinTalkComposerRow.tsx
 * ---------------------------------------------------------------------------
 * Composer row of the `/dev` AIN Talk room (`UPM-OPS-05`): mentions, approval
 * e-mail box, character counter, attached file, draft and send button.
 * Drafts and file reads stay in `AinTalkWidget.tsx`, because they outlive this
 * row when the room or the view changes.
 */

import React, { useRef } from 'react';
import { AIN_TALK_MAX_LENGTH, ainTalkLengthError } from '../shared/ainTalkLength.js';
import type { RoomDraft } from './ainTalkComposer.ts';
import { QUICK_MENTIONS } from './ainTalkTypes.ts';
import type { DevHqLocale } from './devHqTypes.ts';

export interface AinTalkComposerRowProps {
  readonly locale: DevHqLocale;
  readonly draft: RoomDraft;
  readonly sending: boolean;
  readonly readingFile: boolean;
  readonly emailAvailable: boolean;
  readonly requestApprovalEmail: boolean;
  readonly approvalNotice: string | null;
  readonly mentionOpen: boolean;
  readonly onMentionOpenChange: (open: boolean) => void;
  readonly onRequestApprovalEmailChange: (checked: boolean) => void;
  readonly onTextChange: (text: string) => void;
  readonly onSelectFile: (file: File) => void;
  readonly onRemoveAttachment: () => void;
  readonly onSend: () => void;
}

export const AinTalkComposerRow: React.FC<AinTalkComposerRowProps> = ({
  locale,
  draft: { text, attachment },
  sending,
  readingFile,
  emailAvailable,
  requestApprovalEmail,
  approvalNotice,
  mentionOpen,
  onMentionOpenChange,
  onRequestApprovalEmailChange,
  onTextChange,
  onSelectFile,
  onRemoveAttachment,
  onSend,
}) => {
  const isKo = locale === 'ko';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lengthError = ainTalkLengthError(text, locale);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onSelectFile(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!readingFile) onSend();
  };

  return (
    <>
      {mentionOpen && (
        <div className="devhq-aintalk-mentions">
          {QUICK_MENTIONS.map((nick) => (
            <button
              key={nick}
              type="button"
              className="devhq-aintalk-mention-pill"
              onClick={() => {
                onTextChange(`${text ? `${text} ` : ''}@${nick} `);
                onMentionOpenChange(false);
              }}
            >
              @{nick}
            </button>
          ))}
        </div>
      )}

      <div className="devhq-aintalk-approval-row">
        {emailAvailable && (
          <label className="devhq-aintalk-approval-toggle">
            <input
              type="checkbox"
              checked={requestApprovalEmail}
              onChange={(e) => onRequestApprovalEmailChange(e.target.checked)}
            />
            <span>
              {isKo ? '전송 시 1클릭 개발 승인 이메일 받기' : 'Send 1-click dev approval email'}
            </span>
          </label>
        )}
        <span>{text.length} / {AIN_TALK_MAX_LENGTH}</span>
        {approvalNotice && (
          <span className="devhq-aintalk-approval-notice">{approvalNotice}</span>
        )}
      </div>
      {lengthError && <div className="devhq-aintalk-error" role="alert">{lengthError}</div>}
      {attachment && (
        <div className="devhq-aintalk-attach-preview">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            {attachment.url.startsWith('data:image/') && (
              <img
                src={attachment.url}
                alt={attachment.name}
                className="devhq-aintalk-attach-thumb"
              />
            )}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              📎 {attachment.name}
            </span>
          </div>
          <button
            type="button"
            className="devhq-aintalk-close-btn"
            style={{ width: 22, height: 22, fontSize: 11 }}
            aria-label={isKo ? '첨부 취소' : 'Remove attachment'}
            onClick={onRemoveAttachment}
          >
            ✕
          </button>
        </div>
      )}
      <form className="devhq-aintalk-composer" onSubmit={handleSubmit}>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.pdf,.txt,.md,.json,.csv"
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />
        <button
          type="button"
          className="devhq-aintalk-mention-btn"
          data-devhq-aintalk-attach-btn="true"
          aria-label={isKo ? '이미지 · 파일 첨부' : 'Attach image or file'}
          title={isKo ? '이미지 · 파일 첨부' : 'Attach image or file'}
          onClick={() => fileInputRef.current?.click()}
        >
          📎
        </button>
        <button
          type="button"
          className="devhq-aintalk-mention-btn"
          aria-label={isKo ? '직원 멘션' : 'Mention staff'}
          onClick={() => onMentionOpenChange(!mentionOpen)}
        >
          @
        </button>
        <input
          type="text"
          className="devhq-aintalk-input"
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder={isKo ? '의장님 메시지를 입력하세요...' : 'Message the team...'}
          aria-invalid={Boolean(lengthError)}
        />
        <button
          type="submit"
          className="devhq-aintalk-send-btn"
          disabled={sending || readingFile || Boolean(lengthError) || (!text.trim() && !attachment)}
        >
          {isKo ? '전송' : 'Send'}
        </button>
      </form>
    </>
  );
};

export default AinTalkComposerRow;

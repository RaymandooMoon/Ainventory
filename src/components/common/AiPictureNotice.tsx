import { tx } from '../../utils/i18n.ts';
import './AiPictureNotice.css';

export const AI_PICTURE_NOTICE_KO = 'AI가 만든 그림입니다. 실제 모습과 다를 수 있습니다.';
export const AI_PICTURE_NOTICE_EN = 'This picture was made by AI. The real look may differ.';

export interface AiPictureNoticeProps {
  lang?: string;
  className?: string;
}

export default function AiPictureNotice({ lang = 'ko', className = '' }: AiPictureNoticeProps) {
  const classes = ['ai-picture-notice', className].filter(Boolean).join(' ');
  return (
    <p className={classes} data-ai-picture-notice="true">
      {tx(lang, AI_PICTURE_NOTICE_KO, AI_PICTURE_NOTICE_EN)}
    </p>
  );
}

import React from 'react';
import { Sparkles } from 'lucide-react';
import s from './Scanner.module.css';

export interface VisionAssistControlsProps {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  showBoost?: boolean;
  boosting?: boolean;
  notice?: string;
  onBoost?: () => void;
  compact?: boolean;
}

const VisionAssistControls: React.FC<VisionAssistControlsProps> = ({
  enabled,
  onToggle,
  showBoost = false,
  boosting = false,
  notice = '',
  onBoost,
  compact = false,
}) => (
  <div className={`${s.visionAssist} ${compact ? s.visionAssistCompact : ''}`} data-testid="vision-assist">
    <button
      type="button"
      className={`${s.visionAssistToggle} ${enabled ? s.visionAssistToggleOn : ''}`}
      aria-pressed={enabled}
      onClick={() => onToggle(!enabled)}
    >
      <Sparkles size={16} aria-hidden />
      {enabled ? 'Vision Assist on' : 'Vision Assist'}
    </button>
    {enabled ? (
      <p className={s.visionAssistPrivacy} role="status">
        When you use Vision Assist, the captured shelf frame is sent to the server for AI reading.
        On-device scanning stays the default.
      </p>
    ) : (
      <p className={s.visionAssistHint}>
        Off by default. On-device scanning stays fast, private, and free.
      </p>
    )}
    {enabled && showBoost && onBoost ? (
      <button
        type="button"
        className={s.visionAssistBoost}
        onClick={onBoost}
        disabled={boosting}
      >
        {boosting ? 'Reading with AI Vision…' : 'Boost with AI Vision'}
      </button>
    ) : null}
    {notice ? (
      <p className={s.visionAssistNotice} role="status" data-testid="vision-assist-notice">
        {notice}
      </p>
    ) : null}
  </div>
);

export default VisionAssistControls;

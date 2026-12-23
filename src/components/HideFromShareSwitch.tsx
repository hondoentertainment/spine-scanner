import s from './share.module.css';

type HideFromShareSwitchProps = {
  title: string;
  hidden: boolean;
  disabled?: boolean;
  onChange: (hidden: boolean) => void;
};

export default function HideFromShareSwitch({
  title,
  hidden,
  disabled = false,
  onChange,
}: HideFromShareSwitchProps) {
  return (
    <div className={s.hideSwitch}>
      <span className={s.hideSwitchLabel}>Hide from shared links</span>
      <button
        type="button"
        role="switch"
        className={`${s.hideSwitchBtn} ${hidden ? s.hideSwitchOn : ''}`}
        aria-checked={hidden}
        aria-label={`Hide ${title} from shared links`}
        disabled={disabled}
        onClick={() => onChange(!hidden)}
      >
        <span className={s.hideSwitchThumb} aria-hidden />
        <span className={s.hideSwitchState}>{hidden ? 'Hidden' : 'Visible'}</span>
      </button>
    </div>
  );
}

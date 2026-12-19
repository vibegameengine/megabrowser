import { useEffect, useRef } from 'react';
import { useI18n } from '../../i18n/i18n.tsx';

export interface FindState {
  open: boolean;
  text: string;
  found: boolean;
  current: number;
  total: number;
}

export interface FindBarProps {
  state: FindState;
  focusNonce: number;
  onChange: (text: string) => void;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onFocusShell: () => void;
}

export function FindBar(props: FindBarProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusShellRef = useRef(props.onFocusShell);
  focusShellRef.current = props.onFocusShell;

  useEffect(() => {
    if (!props.state.open || props.focusNonce === 0) return;
    focusShellRef.current();
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [props.state.open, props.focusNonce]);

  if (!props.state.open) return null;
  const counter = props.state.text ? `${props.state.total ? props.state.current : 0}/${props.state.total}` : '';

  return (
    <div className="find-box" data-testid="find-box">
      <input
        ref={inputRef}
        className={`find-input${props.state.found ? '' : ' missing'}`}
        data-focus-key="find"
        placeholder={t('find.placeholder')}
        value={props.state.text}
        data-testid="find-input"
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={(event) => props.onKeyDown(event.nativeEvent)}
      />
      <span className="find-count" data-testid="find-count">
        {counter}
      </span>
      <button className="icon-button" title={t('find.previous')} data-testid="find-previous" onClick={props.onPrevious}>
        ˄
      </button>
      <button className="icon-button" title={t('find.next')} data-testid="find-next" onClick={props.onNext}>
        ˅
      </button>
      <button className="icon-button" title={t('find.close')} data-testid="find-close" onClick={props.onClose}>
        ×
      </button>
    </div>
  );
}

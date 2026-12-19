import type React from 'react';
import { closeTooltipOverlay, showTooltipOverlay } from './overlayStore.ts';

export function tooltipHandlers(text: string) {
  return {
    'data-tooltip-text': text,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => showTooltipOverlay(e.currentTarget, text),
    onMouseLeave: () => closeTooltipOverlay(),
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if (e.currentTarget.matches(':focus-visible')) showTooltipOverlay(e.currentTarget, text);
    },
    onBlur: () => closeTooltipOverlay(),
  };
}

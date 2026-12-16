import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent } from 'react';

// The close button is hidden when the panel is docked. Let Tab leave a drawer
// normally, dismissing it so the next focused control isn't behind the backdrop.
export function useDrawer(open: boolean, onClose: () => void) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!open || !closeButton.current?.getClientRects().length) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current.focus({ preventScroll: true });
  }, [open]);

  function dismiss() {
    onClose();
    opener.current?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (open && event.key === 'Escape' && closeButton.current?.getClientRects().length) {
      event.preventDefault();
      dismiss();
    }
  }

  function onBlur(event: FocusEvent) {
    if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)
      && closeButton.current?.getClientRects().length) onClose();
  }

  return { closeButton, dismiss, onKeyDown, onBlur };
}

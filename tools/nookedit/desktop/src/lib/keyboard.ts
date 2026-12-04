export function modifierKeyLabel(): string {
  return /Mac|iPhone|iPad/i.test(navigator.platform) ? 'Cmd' : 'Ctrl';
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;

  const element = target.closest(
    'input, textarea, select, [contenteditable="true"], [role="textbox"]',
  );
  if (!element) return false;

  // Checkboxes, radios, and buttons are focusable controls, not text entry.
  if (element instanceof HTMLInputElement) {
    return ![
      'checkbox',
      'radio',
      'button',
      'submit',
      'reset',
      'file',
      'range',
      'color',
    ].includes(element.type);
  }

  return true;
}

// Modal dialogs own Escape and typing; global shortcuts should stay quiet
// while one is open.
export function hasOpenDialog(): boolean {
  return document.querySelector('[role="dialog"]') !== null;
}

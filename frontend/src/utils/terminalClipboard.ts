import type React from 'react';
import type { Terminal as XTerm } from '@xterm/xterm';

interface PyWebViewBridge {
  api?: {
    read_clipboard?: () => Promise<string> | string;
    write_clipboard?: (text: string) => Promise<boolean> | boolean;
  };
}

function getDesktopBridge(): PyWebViewBridge | undefined {
  return (window as unknown as { pywebview?: PyWebViewBridge }).pywebview;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  // 1. Native Windows desktop bridge (pywebview — zero permission prompt)
  const bridge = getDesktopBridge();
  if (bridge?.api?.write_clipboard) {
    try {
      const ok = await bridge.api.write_clipboard(text);
      if (ok) return true;
    } catch {
      // fall through to browser APIs
    }
  }

  // 2. Modern Async Clipboard API
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to legacy execCommand
    }
  }

  // 3. Legacy fallback (works over plain HTTP on LAN IPs)
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function readTextFromClipboard(): Promise<string | null> {
  // 1. Native Windows desktop bridge (pywebview — zero permission prompt)
  const bridge = getDesktopBridge();
  if (bridge?.api?.read_clipboard) {
    try {
      const txt = await bridge.api.read_clipboard();
      if (typeof txt === 'string') return txt;
    } catch {
      // fall through to browser API
    }
  }

  // 2. Modern Async Clipboard API
  if (navigator.clipboard?.readText) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return null;
    }
  }

  return null;
}

export async function copyTerminalSelection(
  term: XTerm | null,
  onFeedback?: (msg: string) => void,
  clearAfter = false
): Promise<boolean> {
  if (!term) return false;
  const selected = term.getSelection();
  if (!selected) {
    onFeedback?.('Sélectionne du texte d’abord');
    return false;
  }
  const ok = await copyTextToClipboard(selected);
  if (ok) {
    if (clearAfter) term.clearSelection();
    onFeedback?.('Copié !');
    return true;
  }
  onFeedback?.('Échec de la copie');
  return false;
}

export async function pasteIntoTerminal(
  term: XTerm | null,
  onFeedback?: (msg: string) => void
): Promise<boolean> {
  if (!term) return false;
  const text = await readTextFromClipboard();
  if (text && text.length > 0) {
    term.paste(text);
    term.focus();
    onFeedback?.('Collé !');
    return true;
  }
  onFeedback?.('Presse-papiers vide ou bloqué (essaie Ctrl+V)');
  term.focus();
  return false;
}

/**
 * Wires ergonomic Copy & Paste shortcuts to an xterm.js instance:
 * - Ctrl+C when text is selected (or Ctrl+Shift+C / Ctrl+Insert) -> copies selection
 * - Ctrl+C without selection -> sends ^C (SIGINT) to remote router/Linux shell as usual
 * - Ctrl+V -> lets browser native paste fire cleanly (zero double-paste, works on HTTP & desktop)
 * - Ctrl+Shift+V / Shift+Insert -> reads clipboard and pastes via term.paste()
 */
export function attachTerminalClipboard(
  term: XTerm,
  onFeedback?: (msg: string) => void
): () => void {
  term.attachCustomKeyEventHandler((e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    const isMod = e.ctrlKey || e.metaKey;

    // Copy: Ctrl+C (only if text selected), Ctrl+Shift+C, or Ctrl+Insert
    const isCopyCombo =
      (isMod && !e.altKey && key === 'c' && (e.shiftKey || term.hasSelection())) ||
      (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'Insert');

    if (isCopyCombo) {
      if (e.type === 'keydown') {
        e.preventDefault();
        e.stopPropagation();
        if (term.hasSelection()) {
          void copyTerminalSelection(term, onFeedback, false);
        }
      }
      return false;
    }

    // Paste via Ctrl+V: return false WITHOUT preventDefault so the browser's native
    // paste event fires once on xterm's hidden textarea (handled natively by xterm.paste)
    if (isMod && !e.altKey && !e.shiftKey && key === 'v') {
      return false;
    }

    // Paste via Ctrl+Shift+V or Shift+Insert
    const isAltPasteCombo =
      (isMod && e.shiftKey && !e.altKey && key === 'v') ||
      (!e.ctrlKey && !e.altKey && e.shiftKey && e.key === 'Insert');

    if (isAltPasteCombo) {
      if (e.type === 'keydown') {
        e.preventDefault();
        e.stopPropagation();
        void pasteIntoTerminal(term, onFeedback);
      }
      return false;
    }

    return true;
  });

  const textarea = term.textarea;
  const onNativePaste = () => {
    onFeedback?.('Collé !');
  };
  textarea?.addEventListener('paste', onNativePaste);

  return () => {
    textarea?.removeEventListener('paste', onNativePaste);
  };
}

/**
 * PuTTY / EVE-NG style right-click inside the terminal:
 * - If text is selected -> copies selection & clears highlight
 * - If nothing is selected -> pastes clipboard directly into the terminal
 */
export function handleTerminalContextMenu(
  e: React.MouseEvent,
  term: XTerm | null,
  onFeedback?: (msg: string) => void
): void {
  e.preventDefault();
  if (!term) return;
  if (term.hasSelection()) {
    void copyTerminalSelection(term, onFeedback, true);
  } else {
    void pasteIntoTerminal(term, onFeedback);
  }
}

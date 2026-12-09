const OVERLAY_HOST_ID = 'inspectra-floating-overlay-host';
const MINIMIZED_BTN_ID = 'inspectra-minimized-btn';
const THEME_STORAGE_KEY = 'inspectra.theme.v1';
const MSG_TOGGLE_OVERLAY = 'INSPECTRA_TOGGLE_OVERLAY';
const MSG_CLOSE_OVERLAY = 'INSPECTRA_CLOSE_OVERLAY';
const MSG_MINIMIZE_OVERLAY = 'INSPECTRA_MINIMIZE_OVERLAY';
const MSG_RESTORE_OVERLAY = 'INSPECTRA_RESTORE_OVERLAY';

type ThemeMode = 'light' | 'dark';

function parseTheme(value: unknown): ThemeMode {
  return value === 'dark' ? 'dark' : 'light';
}

// Guard against duplicate injection
const win = window as unknown as { __INSPECTRA_OVERLAY_LOADED?: boolean };
if (!win.__INSPECTRA_OVERLAY_LOADED) {
  win.__INSPECTRA_OVERLAY_LOADED = true;

  // ── State ────────────────────────────────────────────────────────────────
  type OverlayState = 'CLOSED' | 'OPEN' | 'MINIMIZED';
  let currentState: OverlayState = 'CLOSED';
  let minimizeTimer: number | null = null;
  let currentTheme: ThemeMode = 'light';

  function applyHostTheme(host: HTMLElement, frame: HTMLIFrameElement | null, theme: ThemeMode): void {
    const isDark = theme === 'dark';
    host.style.borderRadius = '18px';
    host.style.boxShadow = isDark
      ? '0 24px 64px rgba(2, 6, 23, 0.72), 0 8px 24px rgba(2, 6, 23, 0.45)'
      : '0 24px 56px rgba(15, 23, 42, 0.16), 0 6px 18px rgba(37, 99, 235, 0.10)';
    host.style.border = isDark
      ? '1px solid rgba(148, 163, 184, 0.18)'
      : '1px solid rgba(15, 23, 42, 0.10)';
    host.style.background = isDark ? '#090E1A' : '#F2F6FC';
    host.style.colorScheme = theme;
    if (frame) {
      frame.style.background = isDark ? '#090E1A' : '#F2F6FC';
      frame.style.colorScheme = theme;
    }
  }

  function applyMinimizedTheme(btn: HTMLElement, theme: ThemeMode, hovered = false): void {
    const isDark = theme === 'dark';
    btn.style.borderRadius = '14px';
    btn.style.border = isDark
      ? '1px solid rgba(148, 163, 184, 0.24)'
      : '1px solid rgba(15, 23, 42, 0.12)';
    btn.style.background = isDark
      ? 'linear-gradient(180deg, rgba(24, 34, 58, 0.96), rgba(14, 21, 38, 0.94))'
      : 'linear-gradient(180deg, rgba(255, 255, 255, 0.98), rgba(240, 245, 255, 0.94))';
    btn.style.boxShadow = isDark
      ? hovered
        ? '0 14px 32px rgba(37, 99, 235, 0.42), 0 4px 12px rgba(2, 6, 23, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
        : '0 8px 22px rgba(2, 6, 23, 0.60), 0 2px 8px rgba(37, 99, 235, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.10)'
      : hovered
        ? '0 14px 28px rgba(37, 99, 235, 0.24), 0 4px 10px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.98)'
        : '0 8px 20px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(37, 99, 235, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.96)';
  }

  function syncStoredTheme(): void {
    try {
      chrome.storage.local.get(THEME_STORAGE_KEY, (res) => {
        if (chrome.runtime.lastError) return;
        currentTheme = parseTheme(res?.[THEME_STORAGE_KEY]);
        const host = getHost();
        if (host) applyHostTheme(host, host.querySelector('iframe'), currentTheme);
        const btn = getMinimizedBtn();
        if (btn) applyMinimizedTheme(btn, currentTheme);
      });
    } catch {
      /* ignore */
    }
  }

  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !(THEME_STORAGE_KEY in changes)) return;
      currentTheme = parseTheme(changes[THEME_STORAGE_KEY]?.newValue);
      const host = getHost();
      if (host) applyHostTheme(host, host.querySelector('iframe'), currentTheme);
      const btn = getMinimizedBtn();
      if (btn) applyMinimizedTheme(btn, currentTheme);
    });
  } catch {
    /* ignore */
  }

  syncStoredTheme();

  // ── Helpers ──────────────────────────────────────────────────────────────

  function getHost(): HTMLElement | null {
    return document.getElementById(OVERLAY_HOST_ID);
  }

  function getMinimizedBtn(): HTMLElement | null {
    return document.getElementById(MINIMIZED_BTN_ID);
  }

  function cancelMinimizeTimer(): void {
    if (minimizeTimer !== null) {
      window.clearTimeout(minimizeTimer);
      minimizeTimer = null;
    }
  }

  /** Remove everything Inspectra has injected into the page. */
  function removeAll(): void {
    cancelMinimizeTimer();
    getHost()?.remove();
    getMinimizedBtn()?.remove();
    try {
      document.getElementById('inspectra-issue-marker-layer')?.remove();
      window.dispatchEvent(new CustomEvent('inspectra-clear-markers'));
    } catch {
      /* ignore */
    }
    currentState = 'CLOSED';
  }

  // ── Create the full overlay ──────────────────────────────────────────────

  function createOverlay(): HTMLElement {
    // Ensure no duplicates
    cancelMinimizeTimer();
    getHost()?.remove();
    getMinimizedBtn()?.remove();

    const host = document.createElement('div');
    host.id = OVERLAY_HOST_ID;
    host.setAttribute('data-inspectra-overlay', 'true');
    host.style.all = 'initial';
    Object.assign(host.style, {
      position: 'fixed',
      top: '20px',
      right: '20px',
      width: 'min(460px, calc(100vw - 24px))',
      height: 'min(780px, 80vh)',
      maxHeight: 'calc(100vh - 24px)',
      zIndex: '2147483647',
      borderRadius: '24px',
      overflow: 'hidden',
      pointerEvents: 'auto',
      transition: 'opacity 200ms ease, transform 200ms ease, box-shadow 200ms ease, border-color 200ms ease, background 200ms ease',
      opacity: '1',
      transform: 'scale(1)',
    });

    const frame = document.createElement('iframe');
    frame.title = 'Inspectra';
    frame.src = chrome.runtime.getURL('sidepanel.html');
    frame.setAttribute('allow', 'clipboard-read; clipboard-write');
    Object.assign(frame.style, {
      display: 'block',
      width: '100%',
      height: '100%',
      border: '0',
    });
    applyHostTheme(host, frame, currentTheme);
    syncStoredTheme();
    host.appendChild(frame);
    document.documentElement.appendChild(host);

    currentState = 'OPEN';
    return host;
  }

  // ── Create the minimized floating button ─────────────────────────────────

  function createMinimizedButton(): HTMLElement {
    // Remove existing if any
    getMinimizedBtn()?.remove();

    const btn = document.createElement('button');
    btn.id = MINIMIZED_BTN_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Open Inspectra');
    btn.setAttribute('title', 'Open Inspectra');
    btn.style.all = 'initial';
    Object.assign(btn.style, {
      position: 'fixed',
      bottom: '20px',
      right: '20px',
      width: '50px',
      height: '50px',
      zIndex: '2147483647',
      borderRadius: '16px',
      cursor: 'pointer',
      pointerEvents: 'auto',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      transition: 'transform 200ms ease, box-shadow 200ms ease, opacity 200ms ease, background 200ms ease',
      opacity: '1',
      transform: 'scale(1)',
      padding: '6px',
      margin: '0',
      outline: 'none',
      boxSizing: 'border-box',
    });
    applyMinimizedTheme(btn, currentTheme, false);
    const logo = document.createElement('img');
    logo.src = chrome.runtime.getURL('icons/icon128.png');
    logo.alt = '';
    Object.assign(logo.style, {
      display: 'block',
      width: '100%',
      height: '100%',
      borderRadius: '10px',
      objectFit: 'cover',
      pointerEvents: 'none',
    });
    btn.appendChild(logo);

    // Hover effect
    btn.addEventListener('mouseenter', () => {
      btn.style.transform = 'scale(1.08)';
      applyMinimizedTheme(btn, currentTheme, true);
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.transform = 'scale(1)';
      applyMinimizedTheme(btn, currentTheme, false);
    });

    // Click to restore
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      restoreOverlay();
    });

    document.documentElement.appendChild(btn);
    return btn;
  }

  // ── State transitions ────────────────────────────────────────────────────

  function minimizeOverlay(): void {
    const host = getHost();
    if (host) {
      // Animate out, but never let a stale timer hide a restored overlay.
      cancelMinimizeTimer();
      host.style.opacity = '0';
      host.style.transform = 'scale(0.95)';
      minimizeTimer = window.setTimeout(() => {
        minimizeTimer = null;
        if (currentState === 'MINIMIZED') host.style.display = 'none';
      }, 200);
    }
    createMinimizedButton();
    currentState = 'MINIMIZED';
  }

  function restoreOverlay(): void {
    cancelMinimizeTimer();
    getMinimizedBtn()?.remove();

    let host = getHost();
    if (host) {
      // Restore visibility
      host.style.display = '';
      // Force reflow to trigger transition
      void host.offsetHeight;
      host.style.opacity = '1';
      host.style.transform = 'scale(1)';
    } else {
      // Host was somehow removed, recreate
      host = createOverlay();
    }
    currentState = 'OPEN';
  }

  function closeOverlay(): boolean {
    const hadOverlay = !!(getHost() || getMinimizedBtn());
    removeAll();
    return hadOverlay;
  }

  function toggleOverlay(): void {
    if (currentState === 'OPEN') {
      closeOverlay();
    } else if (currentState === 'MINIMIZED') {
      restoreOverlay();
    } else {
      createOverlay();
    }
  }

  // ── Message listener ─────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((message: { type?: string }, _sender, sendResponse) => {
    if (message?.type === MSG_TOGGLE_OVERLAY) {
      toggleOverlay();
      sendResponse({ ok: true, state: currentState });
      return true;
    }
    if (message?.type === MSG_CLOSE_OVERLAY) {
      const removed = closeOverlay();
      sendResponse({ ok: true, removed, state: currentState });
      return true;
    }
    if (message?.type === MSG_MINIMIZE_OVERLAY) {
      minimizeOverlay();
      sendResponse({ ok: true, state: currentState });
      return true;
    }
    if (message?.type === MSG_RESTORE_OVERLAY) {
      restoreOverlay();
      sendResponse({ ok: true, state: currentState });
      return true;
    }
    return false;
  });
}

export {};

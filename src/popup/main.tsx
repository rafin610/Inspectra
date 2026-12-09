import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MSG_RESTORE_OVERLAY, isScannableUrl } from '../shared/messages';
import { getInitialTheme } from '../shared/theme';
import { useTheme } from '../shared/useTheme';
import { IconArrowRight, IconGlobe, IconMoon, IconShieldCheck, IconSun } from '../sidepanel/components/Icons';
import '../styles/globals.css';

getInitialTheme();

function Popup() {
  const { theme, toggleTheme } = useTheme();
  const [domain, setDomain] = useState('');
  const [scannable, setScannable] = useState(false);

  useEffect(() => {
    chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
      const url = tab?.url ?? '';
      setScannable(isScannableUrl(url));
      try {
        setDomain(url ? new URL(url).hostname : '');
      } catch {
        setDomain(url);
      }
    });
  }, []);

  async function openAuditor() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id !== undefined) {
      try {
        await chrome.tabs.sendMessage(tab.id, { type: MSG_RESTORE_OVERLAY });
      } catch {
        try {
          await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/overlay.js'] });
          await chrome.tabs.sendMessage(tab.id, { type: MSG_RESTORE_OVERLAY });
        } catch {
          // Silent fallback when the page is not ready or is restricted.
        }
      }
    }
    window.close();
  }

  return (
    <div className="in-app w-[308px] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="in-logo-badge shrink-0">
            <img src="/icons/icon128.png" alt="" className="h-6.5 w-6.5 rounded-[7px]" />
          </span>
          <div>
            <h1 className="in-title text-[13.5px] font-bold leading-tight">Inspectra</h1>
            <p className="in-caption text-[11px] leading-tight">Frontend Audit Agent</p>
          </div>
        </div>
        <button
          onClick={toggleTheme}
          className="in-icon-btn"
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          title={theme === 'light' ? 'Dark mode' : 'Light mode'}
        >
          {theme === 'light' ? <IconMoon className="h-3.5 w-3.5" /> : <IconSun className="h-3.5 w-3.5" />}
        </button>
      </div>

      <div className="in-well mt-3 flex items-center gap-2.5 rounded-xl px-3 py-2.5">
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--in-border-subtle)]"
          style={{ background: 'var(--in-raised)' }}
        >
          <IconGlobe className="in-caption h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="in-caption text-[10px] font-medium uppercase tracking-wider">Current tab</p>
          <p className="in-title truncate font-mono text-xs font-semibold">{domain || '—'}</p>
        </div>
        {scannable && (
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--in-ok)]" title="Ready to inspect" />
        )}
      </div>

      {!scannable && (
        <p className="in-notice-warn mt-2.5 rounded-xl px-3 py-2 text-[11.5px] leading-snug text-[var(--in-warn)]">
          This page cannot be scanned by Chrome extensions.
        </p>
      )}

      <button
        onClick={openAuditor}
        disabled={!scannable}
        className="in-btn-primary mt-3 inline-flex w-full items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold"
      >
        <span>{scannable ? 'Open Auditor' : 'Unavailable on this page'}</span>
        {scannable && <IconArrowRight className="h-3.5 w-3.5" />}
      </button>

      <div className="mt-2.5 flex items-center justify-center gap-1.5 text-[10.5px]">
        <IconShieldCheck className="h-3 w-3 shrink-0 text-[var(--in-ok)]" />
        <span className="in-caption">Runs locally · optional AI insights</span>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Popup />
  </React.StrictMode>,
);

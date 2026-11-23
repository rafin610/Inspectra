import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MSG_RESTORE_OVERLAY, isScannableUrl } from '../shared/messages';
import '../styles/globals.css';

function Popup() {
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
    <div className="in-app w-72 p-4">
      <div className="flex items-center gap-2">
        <img src="/icons/icon128.png" alt="" className="h-8 w-8 rounded-lg" />
        <div>
          <h1 className="in-title text-sm font-bold">Inspectra</h1>
          <p className="in-caption text-xs">Website UI & Frontend Auditor</p>
        </div>
      </div>

      <div className="in-well mt-3 rounded-lg px-3 py-2">
        <p className="in-caption text-xs">Current website</p>
        <p className="in-title truncate text-sm font-medium">{domain || '—'}</p>
      </div>

      {!scannable && (
        <p className="mt-2 text-xs leading-relaxed text-[var(--in-warn)]">
          This page cannot be scanned by Chrome extensions.
        </p>
      )}

      <button
        onClick={openAuditor}
        disabled={!scannable}
        className="in-btn-primary mt-3 w-full px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
      >
        {scannable ? 'Open Auditor' : 'Unavailable on this page'}
      </button>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Popup />
  </React.StrictMode>,
);

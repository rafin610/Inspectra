import { useState } from 'react';
import { IconCheck, IconCopy } from './Icons';

export default function PromptView({
  prompt,
  onScanAgain,
  hasAIInsights,
}: {
  prompt: string;
  onScanAgain: () => void;
  hasAIInsights?: boolean;
}) {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  async function copy() {
    let copied = false;
    try {
      await navigator.clipboard.writeText(prompt);
      copied = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = prompt;
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        ta.remove();
      }
    }
    setCopyStatus(copied ? 'copied' : 'error');
    window.setTimeout(() => setCopyStatus('idle'), 2500);
  }

  return (
    <div className="in-card overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between gap-2 border-b in-divider px-4 py-3">
        <div className="flex items-center gap-2">
          <p className="in-title text-[13px] font-bold">Coding AI Prompt</p>
          <span
            className="rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wide"
            style={
              hasAIInsights
                ? {
                    background: 'var(--in-accent-wash)',
                    border: '1px solid var(--in-accent-border)',
                    color: 'var(--in-accent)',
                  }
                : {
                    background: 'var(--in-ok-wash)',
                    border: '1px solid var(--in-ok-border)',
                    color: 'var(--in-ok)',
                  }
            }
          >
            {hasAIInsights ? 'LOCAL + AI' : 'LOCAL ENGINE'}
          </span>
        </div>
        <span className="in-caption in-tabular font-mono text-[10.5px]">
          {prompt.length.toLocaleString()} chars
        </span>
      </div>

      <div className="p-3.5">
        <pre className="in-code max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl p-3 font-mono text-[11px] leading-relaxed">
          {prompt}
        </pre>

        <div className="mt-3 flex gap-2">
          <button
            onClick={copy}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold transition-all ${
              copyStatus === 'copied' ? 'in-btn-ok' : 'in-btn-primary'
            }`}
          >
            {copyStatus === 'copied' ? (
              <>
                <IconCheck className="h-3.5 w-3.5" />
                Prompt copied
              </>
            ) : copyStatus === 'error' ? (
              'Clipboard unavailable'
            ) : (
              <>
                <IconCopy className="h-3.5 w-3.5" />
                Copy Prompt
              </>
            )}
          </button>
          <button
            onClick={onScanAgain}
            className="in-btn-ghost px-3.5 py-2 text-xs font-semibold"
          >
            Scan Again
          </button>
        </div>
      </div>
    </div>
  );
}

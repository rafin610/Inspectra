import { useState } from 'react';
import type { AuditIssue } from '../../shared/types';
import { SEVERITY_STYLE, severityLabel } from './severity';

export default function IssueCard({
  issue,
  index,
  pageUrl,
  onSelect,
}: {
  issue: AuditIssue;
  index: number;
  pageUrl: string;
  onSelect?: () => void;
}) {
  const [open, setOpen] = useState(index < 3);
  const [copyStatus, setCopyStatus] = useState('');

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyStatus('Copied');
    } catch {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = value;
        document.body.appendChild(textarea);
        textarea.select();
        try {
          const copied = document.execCommand('copy');
          setCopyStatus(copied ? 'Copied' : 'Clipboard unavailable');
        } finally {
          textarea.remove();
        }
      } catch {
        setCopyStatus('Clipboard unavailable');
      }
    }
    window.setTimeout(() => setCopyStatus(''), 2000);
  }

  const issueText = [
    `${issue.severity.toUpperCase()} · ${issue.category} · ${issue.title || issue.problem}`,
    `Page: ${(issue.affectedUrls ?? [pageUrl]).join(', ')}`,
    `Element: ${issue.selector || issue.element}`,
    `Evidence: ${issue.evidence}`,
    `Suggested fix: ${issue.suggestedFix || issue.recommendedFix}`,
  ].join('\n');
  const codingPrompt = [
    'Fix this evidence-based frontend audit finding in the existing project. Do not redesign unrelated UI.',
    `Affected page(s): ${(issue.affectedUrls ?? [pageUrl]).join(', ')}`,
    `Issue: ${issue.title || issue.problem}`,
    `Problem: ${issue.problem}`,
    `Observed evidence: ${issue.evidence}`,
    `DOM selector: ${issue.selector || 'No reliable selector was mapped.'}`,
    `Likely root cause: ${issue.rootCause || 'Unconfirmed; inspect the relevant component and styles before changing code.'}`,
    `Expected behavior: Resolve the described user-facing issue while preserving current product behavior and design.`,
    `Suggested implementation: ${issue.suggestedFix || issue.recommendedFix}`,
    'Testing: Verify the affected route at the audited viewport and run relevant existing tests.',
    'Constraints: Make a minimal change, do not invent evidence, and do not alter backend or authentication behavior.',
  ].join('\n');

  return (
    <div className="in-card rounded-xl">
      <button
        onClick={() => {
          setOpen((o) => !o);
          onSelect?.();
        }}
        className="w-full px-3.5 py-3 text-left"
      >
        <div className="flex items-center gap-2">
          <span className={`${SEVERITY_STYLE[issue.severity]}`}>
            {severityLabel(issue.severity)}
          </span>
          <span className="in-chip rounded-md px-1.5 py-0.5 text-[11px] font-medium">
            {issue.category}
          </span>
          {issue.viewport && (
            <span className="in-chip rounded-md px-1.5 py-0.5 text-[11px] font-medium">
              {issue.viewport}
            </span>
          )}
          {issue.stateId && (
            <span className="rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--in-accent)]" style={{ background: 'var(--in-accent-wash)' }}>
              {issue.stateId}
            </span>
          )}
          <span className="in-caption ml-auto text-[11px] font-semibold">
            {Math.round(issue.confidence * 100)}% conf
          </span>
        </div>

        <p className="in-title mt-1.5 text-sm font-semibold leading-snug">
          {index + 1}. {issue.title || (issue.problem.length > 120 ? `${issue.problem.slice(0, 117)}…` : issue.problem)}
        </p>

        <p className="in-caption mt-0.5 truncate font-mono text-[11px]">
          {issue.selector || issue.element}
        </p>
      </button>

      {open && (
        <div className="border-t in-divider px-3.5 py-3 text-[13px] leading-relaxed">
          {issue.title && issue.title !== issue.problem && (
            <div className="mb-2">
              <p className="in-caption text-[10px] font-bold uppercase tracking-wide">Description</p>
              <p className="in-body mt-0.5">{issue.problem}</p>
            </div>
          )}

          <div className="mb-2">
            <p className="in-caption text-[10px] font-bold uppercase tracking-wide">Evidence</p>
            <p className="in-body mt-0.5">{issue.evidence}</p>
          </div>

          {issue.rootCause && (
            <div className="mb-2">
              <p className="in-caption text-[10px] font-bold uppercase tracking-wide">Root Cause</p>
              <p className="in-body mt-0.5">{issue.rootCause}</p>
            </div>
          )}

          {issue.whyItMatters && (
            <div className="mb-2">
              <p className="in-caption text-[10px] font-bold uppercase tracking-wide">User Impact</p>
              <p className="in-body mt-0.5">{issue.whyItMatters}</p>
            </div>
          )}

          <div>
            <p className="in-caption text-[10px] font-bold uppercase tracking-wide">Suggested Fix</p>
            <p className="in-body mt-0.5">{issue.suggestedFix || issue.recommendedFix}</p>
          </div>

          {issue.affectedUrls?.length ? (
            <div className="mt-2">
              <p className="in-caption text-[10px] font-bold uppercase tracking-wide">
                Affected routes ({issue.occurrenceCount ?? issue.affectedUrls.length})
              </p>
              <ul>{issue.affectedUrls.map((url) => <li key={url} className="in-caption break-all font-mono text-[10px]">{url}</li>)}</ul>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2 border-t in-divider pt-2">
            <button onClick={() => void copy(issueText)} className="in-btn-ghost px-2 py-1 text-[11px]">Copy issue</button>
            <button onClick={() => void copy(codingPrompt)} className="in-btn-ghost px-2 py-1 text-[11px]">Copy coding prompt</button>
            {copyStatus && <span className="in-caption text-[10px]">{copyStatus}</span>}
            {issue.selector && (!issue.affectedUrls?.length || issue.affectedUrls.includes(pageUrl)) && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect?.();
                }}
                className="in-btn-ghost ml-auto shrink-0 px-2 py-1 text-[11px] font-semibold"
              >
                Focus on Page
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

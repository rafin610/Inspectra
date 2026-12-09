import { useState } from 'react';
import type { AuditIssue } from '../../shared/types';
import { IconCheck, IconCopy, IconTarget } from './Icons';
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

  const certaintyMeta =
    issue.certainty === 'confirmed'
      ? { label: 'Confirmed', cls: 'in-notice-ok text-[var(--in-ok)]' }
      : issue.certainty === 'ai-inferred'
        ? { label: 'AI Inferred', cls: 'in-cleanup-box in-cleanup-title' }
        : issue.certainty === 'heuristic'
          ? { label: 'Heuristic', cls: 'in-chip' }
          : null;

  return (
    <div className={`in-card in-card-hover in-issue-card in-issue-${issue.severity} rounded-2xl pl-0.5`}>
      <button
        onClick={() => {
          setOpen((o) => !o);
          onSelect?.();
        }}
        className="w-full px-3.5 py-3 text-left"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={SEVERITY_STYLE[issue.severity]}>
            {severityLabel(issue.severity)}
          </span>
          <span className="in-chip rounded-md px-1.5 py-0.5 text-[10.5px] font-medium capitalize">
            {issue.category}
          </span>
          {certaintyMeta && (
            <span className={`${certaintyMeta.cls} rounded-md px-1.5 py-0.5 text-[10px] font-semibold`}>
              {certaintyMeta.label}
            </span>
          )}
          {issue.viewport && (
            <span className="in-chip in-tabular rounded-md px-1.5 py-0.5 text-[10.5px] font-medium">
              {issue.viewport}
            </span>
          )}
          {issue.stateId && (
            <span
              className="rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--in-accent)]"
              style={{
                background: 'var(--in-accent-wash)',
                border: '1px solid var(--in-accent-border)',
              }}
            >
              {issue.stateId}
            </span>
          )}
          <span className="in-caption in-tabular ml-auto text-[10.5px] font-semibold">
            {Math.round(issue.confidence * 100)}% conf
          </span>
        </div>

        <p className="in-title mt-1.5 text-[13px] font-semibold leading-snug">
          <span className="in-caption in-tabular mr-1 font-medium">{index + 1}.</span>
          {issue.title || (issue.problem.length > 120 ? `${issue.problem.slice(0, 117)}…` : issue.problem)}
        </p>

        <p className="in-code in-code-text mt-1.5 inline-block max-w-full truncate rounded-md px-2 py-0.5 font-mono text-[10.5px]">
          {issue.selector || issue.element}
        </p>
      </button>

      {open && (
        <div className="border-t in-divider px-3.5 py-3 text-[12.5px] leading-relaxed">
          {issue.title && issue.title !== issue.problem && (
            <div className="mb-2.5">
              <p className="in-label">Description</p>
              <p className="in-body mt-0.5">{issue.problem}</p>
            </div>
          )}

          <div className="mb-2.5">
            <p className="in-label">Evidence</p>
            <p className="in-body mt-0.5">{issue.evidence}</p>
          </div>

          {issue.rootCause && (
            <div className="mb-2.5">
              <p className="in-label">Root Cause</p>
              <p className="in-body mt-0.5">{issue.rootCause}</p>
            </div>
          )}

          {issue.whyItMatters && (
            <div className="mb-2.5">
              <p className="in-label">Why It Matters</p>
              <p className="in-body mt-0.5">{issue.whyItMatters}</p>
            </div>
          )}

          <div className="in-well rounded-xl px-3 py-2">
            <p className="in-label text-[var(--in-accent)]">Recommended Fix</p>
            <p className="in-title mt-0.5 text-[12px] leading-relaxed">
              {issue.suggestedFix || issue.recommendedFix}
            </p>
          </div>

          {issue.affectedUrls?.length ? (
            <div className="mt-2.5">
              <p className="in-label">
                Affected routes ({issue.affectedUrls.length}
                {issue.occurrenceCount && issue.occurrenceCount > issue.affectedUrls.length
                  ? ` · ${issue.occurrenceCount} occurrences`
                  : ''}
                )
              </p>
              <ul className="mt-0.5 space-y-0.5">
                {issue.affectedUrls.map((url) => (
                  <li key={url} className="in-caption break-all font-mono text-[10px]">
                    {url}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t in-divider pt-2.5">
            <button
              onClick={() => void copy(issueText)}
              className="in-btn-ghost inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium"
            >
              <IconCopy className="h-3 w-3" />
              Copy issue
            </button>
            <button
              onClick={() => void copy(codingPrompt)}
              className="in-btn-ghost inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium"
            >
              <IconCopy className="h-3 w-3" />
              Copy prompt
            </button>
            {copyStatus && (
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--in-ok)]">
                <IconCheck className="h-3 w-3" />
                {copyStatus}
              </span>
            )}
            {issue.selector && (!issue.affectedUrls?.length || issue.affectedUrls.includes(pageUrl)) && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect?.();
                }}
                className="in-btn-accent-soft ml-auto inline-flex shrink-0 items-center gap-1 px-2.5 py-1 text-[11px] font-semibold"
              >
                <IconTarget className="h-3 w-3" />
                Focus
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

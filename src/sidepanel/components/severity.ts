import type { IssueSeverity } from '../../shared/types';

export const SEVERITY_STYLE: Record<IssueSeverity, string> = {
  critical: 'in-sev in-sev-critical',
  major: 'in-sev in-sev-major',
  important: 'in-sev in-sev-major',
  minor: 'in-sev in-sev-minor',
  suggestion: 'in-sev in-sev-suggestion',
  improvement: 'in-sev in-sev-suggestion',
  'potential-cleanup': 'in-sev in-sev-cleanup',
};

export const SEVERITY_DOT: Record<IssueSeverity, string> = {
  critical: 'in-dot-critical',
  major: 'in-dot-major',
  important: 'in-dot-major',
  minor: 'in-dot-minor',
  suggestion: 'in-dot-suggestion',
  improvement: 'in-dot-suggestion',
  'potential-cleanup': 'in-dot-cleanup',
};

export function severityLabel(s: IssueSeverity): string {
  if (s === 'important') return 'major';
  if (s === 'improvement') return 'suggestion';
  return s === 'potential-cleanup' ? 'cleanup' : s;
}

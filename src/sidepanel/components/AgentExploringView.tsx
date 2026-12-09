import type { AgentProgress } from '../../agent/agent-core';
import { IconAlertTriangle, IconCheck, IconPause, IconPlay, IconStop } from './Icons';

export default function AgentExploringView({
  progress,
  onPause,
  onResume,
  onStop,
}: {
  progress: AgentProgress | null;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}) {
  const status = progress?.status ?? 'exploring';
  const step = progress?.currentStep ?? 0;
  const maxSteps = progress?.maxSteps ?? 30;
  const percent = Math.min(100, Math.round((step / Math.max(1, maxSteps)) * 100));

  const isPaused = status === 'paused';
  const isSynthesizing = status === 'synthesizing';

  return (
    <div className="flex flex-col gap-3">
      {/* Status & Controls Card */}
      <div className="in-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                isPaused ? '' : isSynthesizing ? 'animate-bounce' : 'animate-pulse'
              }`}
              style={{
                background: isPaused
                  ? 'var(--in-warn)'
                  : isSynthesizing
                    ? 'var(--in-violet)'
                    : 'var(--in-ok)',
                boxShadow: isPaused
                  ? '0 0 8px var(--in-warn)'
                  : isSynthesizing
                    ? '0 0 8px var(--in-violet)'
                    : '0 0 8px var(--in-ok)',
              }}
            />
            <span className="in-title text-xs font-bold tracking-tight">
              Safe Interaction Audit · {isPaused ? 'Paused' : isSynthesizing ? 'Synthesizing' : 'Exploring'}
            </span>
          </div>
          <span className="in-tabular font-mono text-[11px] font-semibold text-[var(--in-accent)]">
            Step {step} / {maxSteps}
          </span>
        </div>

        {/* Progress track */}
        <div className="in-well mt-2.5 h-1.5 w-full overflow-hidden rounded-full">
          <div
            className="in-progress-fill h-full rounded-full transition-all duration-300"
            style={{ width: `${Math.max(4, percent)}%` }}
          />
        </div>

        {/* Current State & Action */}
        <div className="in-well mt-3 rounded-xl p-3">
          <p className="in-label">Current State</p>
          <p className="in-title mt-0.5 truncate text-xs font-semibold">
            {progress?.currentStateTitle || 'Initial Page'}
          </p>

          <p className="in-label mt-2">Current Action</p>
          <p className="in-body mt-0.5 text-xs font-medium leading-snug">
            {progress?.currentActionDescription || 'Analyzing page...'}
          </p>
        </div>

        {/* Controls */}
        <div className="mt-3 flex gap-2">
          {isPaused ? (
            <button
              onClick={onResume}
              className="in-btn-primary inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs"
            >
              <IconPlay className="h-3 w-3" />
              Resume
            </button>
          ) : (
            <button
              onClick={onPause}
              disabled={isSynthesizing}
              className="in-btn-ghost inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold"
            >
              <IconPause className="h-3 w-3" />
              Pause
            </button>
          )}

          <button
            onClick={onStop}
            disabled={isSynthesizing}
            className="in-btn-danger-ghost inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold"
          >
            <IconStop className="h-3 w-3" />
            Stop Audit
          </button>
        </div>

        {/* Segmented Live Counters */}
        <div className="in-metric-strip mt-3 grid-cols-3 text-center">
          <div className="in-metric-cell px-2 py-2">
            <p className="in-caption text-[10px]">Issues found</p>
            <p className="in-tabular text-xs font-bold text-[var(--in-warn)]">{progress?.issues.length ?? 0}</p>
          </div>
          <div className="in-metric-cell px-2 py-2">
            <p className="in-caption text-[10px]">States</p>
            <p className="in-title in-tabular text-xs font-bold">{progress?.statesInspected.length ?? 1}</p>
          </div>
          <div className="in-metric-cell px-2 py-2">
            <p className="in-caption text-[10px]">Clicks left</p>
            <p className="in-title in-tabular text-xs font-bold">{progress?.clicksRemaining ?? 15}</p>
          </div>
        </div>
      </div>

      {/* Live Exploration Timeline */}
      <div className="in-card flex flex-col gap-2 rounded-2xl p-3.5">
        <div className="flex items-center justify-between">
          <h3 className="in-label">Exploration Timeline</h3>
          <span className="in-caption in-tabular text-[11px]">
            {progress?.timeline.length ?? 0} actions
          </span>
        </div>

        <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto pr-0.5">
          {(!progress?.timeline || progress.timeline.length === 0) && (
            <p className="in-caption py-4 text-center text-xs">Observing initial page...</p>
          )}

          {progress?.timeline.map((stepItem, idx) => {
            const isIssue = stepItem.action.action === 'MARK_ISSUE';
            const actionType = stepItem.action.action;

            return (
              <div
                key={idx}
                className={`flex items-start gap-2 rounded-xl px-2.5 py-2 text-xs ${
                  isIssue ? 'in-notice-warn' : 'in-well'
                }`}
              >
                <span
                  className={`in-chip mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase ${
                    isIssue
                      ? 'text-[var(--in-warn)]'
                      : actionType === 'CLICK'
                        ? 'text-[var(--in-info)]'
                        : actionType === 'SCROLL'
                          ? 'text-[var(--in-accent)]'
                          : 'in-caption'
                  }`}
                >
                  {actionType}
                </span>

                <div className="min-w-0 flex-1">
                  <p className="in-title truncate text-[12px] font-medium">{stepItem.description}</p>
                  <p className="in-caption font-mono text-[10px]">{stepItem.stateId}</p>
                </div>

                <span className="in-caption shrink-0 pt-0.5">
                  {stepItem.result?.success ? (
                    <IconCheck className="h-3.5 w-3.5 text-[var(--in-ok)]" />
                  ) : isIssue ? (
                    <IconAlertTriangle className="h-3.5 w-3.5 text-[var(--in-warn)]" />
                  ) : (
                    '•'
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

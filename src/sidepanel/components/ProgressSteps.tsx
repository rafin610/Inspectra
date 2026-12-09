import { STAGE_LABELS, type ScanStage } from '../hooks/useScan';
import { IconCheck, IconShieldCheck } from './Icons';

const ORDER: ScanStage[] = ['scanning', 'analyzing'];

export default function ProgressSteps({ stage }: { stage: ScanStage }) {
  const activeIdx = Math.max(0, ORDER.indexOf(stage));
  const percent = Math.min(100, Math.round(((activeIdx + 1) / ORDER.length) * 100));

  return (
    <div className="in-card flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="in-title text-[13.5px] font-bold">Scanning Frontend</p>
        <span className="in-chip in-tabular rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold">
          {percent}%
        </span>
      </div>

      <div className="flex flex-col gap-2">
        {STAGE_LABELS.map(({ stage: s, label }, i) => {
          const done = stage === 'done' || activeIdx > i;
          const active = activeIdx === i && stage !== 'done';
          return (
            <div key={s} className="flex items-center gap-2.5 text-xs">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                  done
                    ? 'border-[var(--in-ok-border)] bg-[var(--in-ok-wash)] text-[var(--in-ok)]'
                    : active
                      ? 'border-[var(--in-accent-border)] bg-[var(--in-accent-wash)] text-[var(--in-accent)]'
                      : 'in-caption border-[var(--in-border)] bg-[var(--in-inset)]'
                }`}
              >
                {done ? (
                  <IconCheck className="h-3.5 w-3.5" />
                ) : active ? (
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--in-accent)]" />
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-current opacity-50" />
                )}
              </span>
              <span className={done || active ? 'in-title font-semibold' : 'in-caption'}>{label}</span>
            </div>
          );
        })}
      </div>

      <div className="in-well h-1.5 overflow-hidden rounded-full">
        <div
          className="in-progress-fill h-full rounded-full transition-all duration-500"
          style={{ width: `${percent}%` }}
        />
      </div>

      <div className="in-well flex items-start gap-2 rounded-xl px-3 py-2 text-[11px] leading-snug">
        <IconShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--in-ok)]" />
        <span className="in-caption">
          The page is inspected without resizing or modifying it. Evidence stays in your browser during Standard Analysis.
        </span>
      </div>
    </div>
  );
}

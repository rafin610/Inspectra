// Geometric layout checks over the collected elements:
// horizontal/vertical overflow, clipping, overlaps, fixed/sticky conflicts,
// container sizing, alignment, spacing gaps, whitespace, nested scroll, and CLS risk.

import type { LayoutSignal, ScannedElement } from '../shared/types';
import { buildSelector } from './element-scanner';

function rectsOverlap(a: ScannedElement['rect'], b: ScannedElement['rect']): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function overlapArea(a: ScannedElement['rect'], b: ScannedElement['rect']): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

export function analyzeLayout(elements: ScannedElement[]): {
  signals: LayoutSignal[];
  whitespaceAnomalies: number;
} {
  const signals: LayoutSignal[] = [];
  const seen = new Set<string>();
  const add = (signal: LayoutSignal) => {
    const key = `${signal.kind}|${signal.selector}`;
    if (seen.has(key)) return;
    seen.add(key);
    signals.push(signal);
  };
  let whitespaceAnomalies = 0;

  // 1. Page-level horizontal overflow (only when the page can actually scroll).
  try {
    const doc = document.documentElement;
    const overflowPx = Math.max(0, doc.scrollWidth - window.innerWidth);
    const rootOverflow = window.getComputedStyle(doc).overflowX;
    const bodyOverflow = document.body ? window.getComputedStyle(document.body).overflowX : 'visible';
    const clipped = [rootOverflow, bodyOverflow].some((value) => value === 'hidden' || value === 'clip');
    if (overflowPx > 2 && !clipped) {
      add({
        kind: 'overflow-x',
        selector: 'document',
        detail: `Page scrolls horizontally by ~${overflowPx}px at ${window.innerWidth}px viewport.`,
        metric: `${overflowPx}px`,
      });
    }
  } catch {
    /* ignore */
  }

  // 2. Clipped, vertically truncated, viewport-overflowing, nested-scroll, and shift-risk elements.
  for (const el of elements) {
    if (el.overflow.clippedX && el.rect.width > 40) {
      add({
        kind: 'clipped',
        selector: el.selector,
        detail: `Horizontal content inside <${el.tag}> exceeds container width (${el.overflow.scrollWidth}px vs ${el.overflow.clientWidth}px) under overflow-x: ${el.overflow.x}.`,
        metric: `${(el.overflow.scrollWidth ?? 0) - (el.overflow.clientWidth ?? 0)}px`,
      });
    }

    if (
      el.overflow.clippedY &&
      el.rect.width > 40 &&
      el.rect.height >= 24 &&
      (el.text?.length ?? 0) >= 12
    ) {
      const clippedPx = (el.overflow.scrollHeight ?? 0) - (el.overflow.clientHeight ?? 0);
      add({
        kind: 'overflow-y-clipped',
        selector: el.selector,
        detail: `Vertical content inside <${el.tag}> is clipped by ~${clippedPx}px (${el.overflow.scrollHeight}px content in ${el.overflow.clientHeight}px box with overflow-y: ${el.overflow.y}).`,
        metric: `${clippedPx}px`,
      });
    }

    // Element sticking out past the viewport horizontally.
    if (
      !el.clippedByAncestor &&
      !el.inScrollContainer &&
      el.rect.width > 20 &&
      el.tag !== 'html' &&
      el.tag !== 'body'
    ) {
      const rightOverflow = Math.round(el.rect.x + el.rect.width - window.innerWidth);
      const leftOverflow = Math.round(-el.rect.x);
      if (rightOverflow > 4 || leftOverflow > 4) {
        add({
          kind: 'viewport-overflow',
          selector: el.selector,
          detail: `<${el.tag}> extends ~${Math.max(rightOverflow, leftOverflow)}px past the ${rightOverflow > 4 ? 'right' : 'left'} edge of the ${window.innerWidth}px viewport.`,
          metric: `${Math.max(rightOverflow, leftOverflow)}px`,
        });
      }
    }

    if (el.nestedScroll && el.rect.width >= 100 && el.rect.height >= 80) {
      add({
        kind: 'nested-scroll-conflict',
        selector: el.selector,
        detail: `Scrollable <${el.tag}> (${el.overflow.x}/${el.overflow.y}) is nested inside another scrollable ancestor, which can trap scroll gestures.`,
      });
    }

    if (
      (el.tag === 'img' || el.tag === 'iframe' || el.tag === 'video') &&
      el.rect.width >= 80 &&
      el.rect.height >= 60 &&
      !(el.styles.attrWidth && el.styles.attrHeight) &&
      !el.styles.aspectRatio
    ) {
      add({
        kind: 'layout-shift-risk',
        selector: el.selector,
        detail: `Visible <${el.tag}> (${el.rect.width}×${el.rect.height}px) has no explicit HTML width/height attributes or CSS aspect-ratio, risking layout shift during load.`,
        metric: `${el.rect.width}x${el.rect.height}`,
      });
    }
  }

  // 3. Fixed / sticky positioning conflicts.
  try {
    const fixedEls = elements.filter(
      (e) =>
        (e.styles.position === 'fixed' || e.styles.position === 'sticky') &&
        e.rect.width >= 120 &&
        e.rect.height >= 32,
    );
    const interactiveTargets = elements.filter(
      (e) =>
        e.isInteractive &&
        e.styles.position !== 'fixed' &&
        e.styles.position !== 'sticky' &&
        e.rect.width >= 16 &&
        e.rect.height >= 16,
    );
    for (const overlay of fixedEls) {
      const vhRatio = overlay.rect.height / Math.max(1, window.innerHeight);
      if (overlay.rect.width >= window.innerWidth * 0.45 && vhRatio >= 0.24) {
        add({
          kind: 'fixed-sticky-conflict',
          selector: overlay.selector,
          detail: `${overlay.styles.position} <${overlay.tag}> occupies ${Math.round(vhRatio * 100)}% of viewport height (${overlay.rect.height}px of ${window.innerHeight}px), crowding visible content.`,
          metric: `${Math.round(vhRatio * 100)}%`,
        });
        continue;
      }
      if (overlay.styles.position === 'fixed') {
        const coveredControl = interactiveTargets.find(
          (ctrl) =>
            ctrl.parentSelector !== overlay.selector &&
            ctrl.selector !== overlay.selector &&
            rectsOverlap(overlay.rect, ctrl.rect) &&
            overlapArea(overlay.rect, ctrl.rect) / Math.max(1, ctrl.rect.width * ctrl.rect.height) > 0.35,
        );
        if (coveredControl) {
          add({
            kind: 'fixed-sticky-conflict',
            selector: overlay.selector,
            detail: `Fixed <${overlay.tag}> overlaps interactive control ${coveredControl.selector} at the current scroll position.`,
          });
        }
      }
    }
  } catch {
    /* ignore */
  }

  // 4. Overlaps between meaningful sibling-level blocks.
  const boxes = elements.filter((e) => e.rect.width > 30 && e.rect.height > 16);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.selector === b.parentSelector || b.selector === a.parentSelector) continue;
      if (
        ['fixed', 'sticky'].includes(a.styles.position ?? '') ||
        ['fixed', 'sticky'].includes(b.styles.position ?? '')
      ) {
        continue;
      }
      if (!rectsOverlap(a.rect, b.rect)) continue;
      const area = overlapArea(a.rect, b.rect);
      const smaller = Math.min(a.rect.width * a.rect.height, b.rect.width * b.rect.height);
      if (smaller <= 0) continue;
      if (area / smaller > 0.94) continue;
      if (area / smaller > 0.25) {
        add({
          kind: 'overlap',
          selector: `${a.selector} ↔ ${b.selector}`,
          detail: `Two visible sibling-level blocks overlap substantially (~${Math.round((area / smaller) * 100)}% of the smaller element). Verify whether this is an intentional overlay.`,
          metric: `${Math.round((area / smaller) * 100)}%`,
        });
        if (signals.length > 75) break;
      }
    }
    if (signals.length > 75) break;
  }

  // 5. Sibling alignment, spacing gaps, and container sizing consistency.
  try {
    const groups = new Map<string, ScannedElement[]>();
    for (const el of elements) {
      if (el.rect.width < 12 || el.rect.height < 12) continue;
      const key = `${el.parentSelector ?? 'root'}::${el.tag}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(el);
    }

    for (const [, group] of groups) {
      // Misaligned left edges in vertical stacks.
      if (group.length >= 4) {
        const ys = group.map((g) => g.rect.y).sort((x, y) => x - y);
        if (ys[ys.length - 1] - ys[0] >= 40) {
          const xs = group.map((g) => g.rect.x).sort((x, y) => x - y);
          const spread = xs[xs.length - 1] - xs[0];
          if (spread > 12) {
            let bestCount = 0;
            for (const candidate of xs) {
              const count = xs.filter((x) => Math.abs(x - candidate) <= 8).length;
              if (count > bestCount) bestCount = count;
            }
            if (bestCount / group.length >= 0.6 && group.length - bestCount <= 2) {
              add({
                kind: 'misaligned',
                selector: group[0].parentSelector ?? group[0].selector,
                detail: `${group.length} vertically repeated <${group[0].tag}> siblings mostly share one left edge, but outliers are offset by ~${Math.round(spread)}px.`,
                metric: `${Math.round(spread)}px`,
              });
            }
          }
        }
      }

      // Inconsistent gaps along vertical stack or single horizontal row.
      if (group.length >= 4) {
        const sortedY = [...group].sort((a, b) => a.rect.y - b.rect.y);
        const sameColumn = Math.max(...group.map((g) => g.rect.x)) - Math.min(...group.map((g) => g.rect.x)) <= 24;
        if (sameColumn) {
          const gaps: number[] = [];
          for (let k = 1; k < sortedY.length; k += 1) {
            const g = sortedY[k].rect.y - (sortedY[k - 1].rect.y + sortedY[k - 1].rect.height);
            if (g >= 2 && g <= 140) gaps.push(g);
          }
          if (gaps.length >= 3) {
            const minGap = Math.min(...gaps);
            const maxGap = Math.max(...gaps);
            if (maxGap - minGap >= 16 && maxGap / Math.max(1, minGap) >= 2.2) {
              add({
                kind: 'inconsistent-gap',
                selector: group[0].parentSelector ?? group[0].selector,
                detail: `Vertical spacing between repeated <${group[0].tag}> siblings varies from ${minGap}px to ${maxGap}px.`,
                metric: `${minGap}-${maxGap}px`,
              });
            }
          }
        } else {
          const rowYSpread = Math.max(...group.map((g) => g.rect.y)) - Math.min(...group.map((g) => g.rect.y));
          if (rowYSpread <= 14) {
            const sortedX = [...group].sort((a, b) => a.rect.x - b.rect.x);
            const gaps: number[] = [];
            for (let k = 1; k < sortedX.length; k += 1) {
              const g = sortedX[k].rect.x - (sortedX[k - 1].rect.x + sortedX[k - 1].rect.width);
              if (g >= 2 && g <= 120) gaps.push(g);
            }
            if (gaps.length >= 3) {
              const minGap = Math.min(...gaps);
              const maxGap = Math.max(...gaps);
              if (maxGap - minGap >= 16 && maxGap / Math.max(1, minGap) >= 2.2) {
                add({
                  kind: 'inconsistent-gap',
                  selector: group[0].parentSelector ?? group[0].selector,
                  detail: `Horizontal spacing between <${group[0].tag}> siblings in the same row varies from ${minGap}px to ${maxGap}px.`,
                  metric: `${minGap}-${maxGap}px`,
                });
              }
            }
          }
        }
      }

      // Container sizing inconsistencies in same-row repeated cards/boxes.
      if (group.length >= 3 && ['div', 'article', 'section', 'li'].includes(group[0].tag)) {
        const rowBlocks = group.filter((g) => g.rect.width >= 100 && g.rect.height >= 48);
        if (rowBlocks.length >= 3) {
          const ySpread = Math.max(...rowBlocks.map((g) => g.rect.y)) - Math.min(...rowBlocks.map((g) => g.rect.y));
          if (ySpread <= 14) {
            const heights = rowBlocks.map((g) => g.rect.height);
            const minH = Math.min(...heights);
            const maxH = Math.max(...heights);
            if (maxH - minH >= 64 && maxH / Math.max(1, minH) >= 2.2) {
              add({
                kind: 'container-inconsistency',
                selector: rowBlocks[0].parentSelector ?? rowBlocks[0].selector,
                detail: `Side-by-side <${rowBlocks[0].tag}> containers vary sharply in height (${minH}px to ${maxH}px) within the same row.`,
                metric: `${minH}-${maxH}px`,
              });
            }
          }
        }
      }
    }
  } catch {
    /* ignore */
  }

  // 6. Excessive whitespace anomalies (empty oversized containers / huge vertical section gaps).
  try {
    const blocks = Array.from(document.querySelectorAll('section, article, main, div.hero, div.section')).slice(0, 40);
    for (const block of blocks) {
      if (block.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
      const rect = block.getBoundingClientRect();
      if (rect.width < 260 || rect.height < 420) continue;
      const cs = window.getComputedStyle(block);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const textLen = (block.textContent ?? '').replace(/\s+/g, ' ').trim().length;
      const hasMedia = Boolean(block.querySelector('img, svg, video, canvas, iframe'));
      if (textLen < 16 && !hasMedia) {
        whitespaceAnomalies += 1;
        add({
          kind: 'excessive-whitespace',
          selector: buildSelector(block),
          detail: `Large container <${block.tagName.toLowerCase()}> (${Math.round(rect.width)}×${Math.round(rect.height)}px) contains minimal text (${textLen} chars) and no visible media.`,
          metric: `${Math.round(rect.height)}px`,
        });
      }
    }
  } catch {
    /* ignore */
  }

  return { signals: signals.slice(0, 90), whitespaceAnomalies };
}

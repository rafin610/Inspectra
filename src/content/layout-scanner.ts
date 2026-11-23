// Geometric layout checks over the collected elements:
// overlaps, clipping, horizontal overflow, misalignment, gap inconsistency.

import type { LayoutSignal, ScannedElement } from '../shared/types';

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

export function analyzeLayout(elements: ScannedElement[]): LayoutSignal[] {
  const signals: LayoutSignal[] = [];

  // 1. Page-level horizontal overflow (only when the page can actually scroll).
  try {
    const doc = document.documentElement;
    const overflowPx = Math.max(0, doc.scrollWidth - window.innerWidth);
    const rootOverflow = window.getComputedStyle(doc).overflowX;
    const bodyOverflow = document.body ? window.getComputedStyle(document.body).overflowX : 'visible';
    const clipped = [rootOverflow, bodyOverflow].some((value) => value === 'hidden' || value === 'clip');
    if (overflowPx > 2 && !clipped) {
      signals.push({
        kind: 'overflow-x',
        selector: 'document',
        detail: `Page scrolls horizontally by ~${overflowPx}px at ${window.innerWidth}px viewport.`,
        metric: `${overflowPx}px`,
      });
    }
  } catch {
    /* ignore */
  }

  // 2. Clipped / overflowing elements.
  for (const el of elements) {
    if (el.overflow.clipped && el.rect.width > 40) {
      signals.push({
        kind: 'clipped',
        selector: el.selector,
        detail: `Content inside <${el.tag}> is clipped by a hidden/clip overflow container (overflow ${el.overflow.x}/${el.overflow.y}).`,
      });
    }
    // Element sticking out past the viewport horizontally. Ancestor-clipped
    // or scroll-container content cannot create page scroll on its own.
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
        signals.push({
          kind: 'overflow-x',
          selector: el.selector,
          detail: `<${el.tag}> extends ~${Math.max(rightOverflow, leftOverflow)}px past the ${rightOverflow > 4 ? 'right' : 'left'} viewport edge.`,
        });
      }
    }
  }

  // 3. Overlaps between meaningful boxes (ignore containment, fixed layers,
  // and tiny slivers).
  const boxes = elements.filter((e) => e.rect.width > 30 && e.rect.height > 16);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      // Skip parent/child pairs — nesting is not overlap.
      if (a.selector === b.parentSelector || b.selector === a.parentSelector) continue;
      // Fixed/sticky layers commonly sit over content on purpose.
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
      // If the overlap covers virtually all of one box, this is almost
      // certainly a nested element whose selector chain we did not resolve.
      if (area / smaller > 0.94) continue;
      // Only flag substantial overlaps (>25% of the smaller box).
      if (area / smaller > 0.25) {
        signals.push({
          kind: 'overlap',
          selector: `${a.selector} ↔ ${b.selector}`,
          detail: `Two visible sibling-level blocks overlap substantially (~${Math.round((area / smaller) * 100)}% of the smaller element). Verify whether this is an intentional overlay.`,
        });
        if (signals.length > 60) break;
      }
    }
    if (signals.length > 60) break;
  }

  // 4. Misaligned left edges among vertically repeated siblings (cards, rows).
  try {
    const groups = new Map<string, ScannedElement[]>();
    for (const el of elements) {
      const key = `${el.parentSelector ?? 'root'}::${el.tag}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(el);
    }
    for (const [, group] of groups) {
      if (group.length < 4) continue;
      const ys = group.map((g) => g.rect.y).sort((x, y) => x - y);
      // A horizontal row legitimately has different x positions.
      if (ys[ys.length - 1] - ys[0] < 40) continue;
      const xs = group.map((g) => g.rect.x).sort((x, y) => x - y);
      const spread = xs[xs.length - 1] - xs[0];
      if (spread <= 12) continue;
      // Report only a clear outlier: at least 60% share a common left edge.
      let bestCount = 0;
      for (const candidate of xs) {
        const count = xs.filter((x) => Math.abs(x - candidate) <= 8).length;
        if (count > bestCount) bestCount = count;
      }
      if (bestCount / group.length >= 0.6 && group.length - bestCount <= 2) {
        signals.push({
          kind: 'misaligned',
          selector: group[0].parentSelector ?? group[0].selector,
          detail: `${group.length} vertically repeated <${group[0].tag}> siblings mostly share one left edge, but some are offset (spread ~${Math.round(spread)}px) — possible broken alignment.`,
          metric: `${Math.round(spread)}px`,
        });
      }
    }
  } catch {
    /* ignore */
  }

  return signals.slice(0, 80);
}

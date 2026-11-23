// Non-destructive responsive reasoning at the CURRENT viewport.
// We never resize the user's window. Instead we flag patterns that break
// at small widths: horizontal overflow, fixed px widths, missing viewport
// meta, tiny tap targets, tiny text.

import type { ResponsiveSignal, ScannedElement } from '../shared/types';

export function analyzeResponsive(elements: ScannedElement[]): ResponsiveSignal {
  let overflowPx = 0;
  let hasHorizontalOverflow = false;
  try {
    overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
    // If the document is explicitly clipped, there is no sideways scrolling
    // even when scrollWidth is wider than the viewport.
    const rootOverflow = window.getComputedStyle(document.documentElement).overflowX;
    const bodyOverflow = document.body ? window.getComputedStyle(document.body).overflowX : 'visible';
    const clipped = [rootOverflow, bodyOverflow].some((value) => value === 'hidden' || value === 'clip');
    hasHorizontalOverflow = overflowPx > 2 && !clipped;
  } catch {
    overflowPx = 0;
    hasHorizontalOverflow = false;
  }

  const fixedWidthElements: { selector: string; width: string }[] = [];
  let smallTapTargets = 0;
  let tinyTextNodes = 0;
  const seenFixed = new Set<string>();

  for (const el of elements) {
    const explicitWidth = el.styles.inlineWidth || el.styles.attrWidth || '';
    const minWidth = el.styles.minWidth ?? '';
    const minWidthPx = /^(\d+(?:\.\d+)?)px$/.exec(minWidth);
    const explicitPx = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(explicitWidth);
    const rigidWidth = explicitPx ? parseFloat(explicitPx[1]) : minWidthPx ? parseFloat(minWidthPx[1]) : 0;
    // Only flag widths the page actually authored as explicit values. A
    // computed width on a fluid container is always a resolved pixel value and
    // is not, by itself, evidence of a fixed-width layout.
    if (
      rigidWidth >= 480 &&
      (el.tag === 'div' || el.tag === 'section' || el.tag === 'table' || el.tag === 'img' || el.tag === 'form')
    ) {
      const width = explicitWidth || minWidth;
      const key = `${el.selector}|${width}`;
      if (!seenFixed.has(key)) {
        seenFixed.add(key);
        fixedWidthElements.push({ selector: el.selector, width });
      }
    }
    if (el.isInteractive && el.rect.width > 0 && el.rect.height > 0) {
      // WCAG's target-size minimum has an exception for links inline in text.
      const inlineTextLink = el.tag === 'a' && el.styles.display === 'inline';
      if (!inlineTextLink && (el.rect.width < 24 || el.rect.height < 24)) smallTapTargets += 1;
    }
    const fs = parseFloat(el.styles.fontSize ?? '');
    if (!Number.isNaN(fs) && fs > 0 && fs < 12 && el.text) tinyTextNodes += 1;
  }

  let mediaQueryCount = 0;
  try {
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList | null = null;
      try {
        rules = sheet.cssRules;
      } catch {
        continue; // cross-origin stylesheet — unreadable, skip.
      }
      if (!rules) continue;
      for (const rule of Array.from(rules)) {
        if (rule.type === CSSRule.MEDIA_RULE) mediaQueryCount += 1;
        if (mediaQueryCount > 50) break;
      }
      if (mediaQueryCount > 50) break;
    }
  } catch {
    /* ignore */
  }

  let hasViewportMeta = false;
  let viewportMetaContent = '';
  try {
    const meta = document.querySelector('meta[name="viewport"]');
    viewportMetaContent = meta?.getAttribute('content')?.trim().slice(0, 200) ?? '';
    hasViewportMeta = viewportMetaContent.length > 0;
  } catch {
    hasViewportMeta = false;
  }

  return {
    hasHorizontalOverflow,
    overflowPx,
    fixedWidthElements: fixedWidthElements.slice(0, 20),
    mediaQueryCount,
    hasViewportMeta,
    viewportMetaContent: viewportMetaContent || undefined,
    smallTapTargets,
    tinyTextNodes,
  };
}

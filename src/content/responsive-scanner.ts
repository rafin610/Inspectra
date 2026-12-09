// Non-destructive responsive reasoning at the CURRENT viewport.
// Never resizes the user's window or claims to have tested unmeasured viewports.

import type { LayoutSignal, ResponsiveSignal, ScannedElement } from '../shared/types';
import { buildSelector } from './element-scanner';

export function analyzeResponsive(elements: ScannedElement[]): ResponsiveSignal & {
  unreadableStylesheets: number;
  responsiveMediaRules: number;
} {
  let overflowPx = 0;
  let hasHorizontalOverflow = false;
  try {
    overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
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
    if (
      rigidWidth >= 480 &&
      (el.tag === 'div' || el.tag === 'section' || el.tag === 'table' || el.tag === 'img' || el.tag === 'form' || el.tag === 'nav')
    ) {
      const width = explicitWidth || minWidth;
      const key = `${el.selector}|${width}`;
      if (!seenFixed.has(key)) {
        seenFixed.add(key);
        fixedWidthElements.push({ selector: el.selector, width });
      }
    }
    if (el.isInteractive && el.rect.width > 0 && el.rect.height > 0) {
      const inlineTextLink = el.tag === 'a' && el.styles.display === 'inline';
      if (!inlineTextLink && (el.rect.width < 24 || el.rect.height < 24)) smallTapTargets += 1;
    }
    const fs = parseFloat(el.styles.fontSize ?? '');
    if (!Number.isNaN(fs) && fs > 0 && fs < 12 && el.text) tinyTextNodes += 1;
  }

  let mediaQueryCount = 0;
  let responsiveMediaRules = 0;
  let unreadableStylesheets = 0;
  try {
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList | null = null;
      try {
        rules = sheet.cssRules;
      } catch {
        unreadableStylesheets += 1;
        continue;
      }
      if (!rules) continue;
      for (const rule of Array.from(rules)) {
        if (rule.type === CSSRule.MEDIA_RULE) {
          mediaQueryCount += 1;
          const condition = (rule as CSSMediaRule).conditionText || (rule as CSSMediaRule).media?.mediaText || '';
          if (/(min-width|max-width|width|orientation|aspect-ratio)/i.test(condition)) {
            responsiveMediaRules += 1;
          }
        }
        if (mediaQueryCount > 80) break;
      }
      if (mediaQueryCount > 80) break;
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
    unreadableStylesheets,
    responsiveMediaRules,
  };
}

export function analyzeResponsiveSignals(
  elements: ScannedElement[],
  summary: ReturnType<typeof analyzeResponsive>,
): LayoutSignal[] {
  const signals: LayoutSignal[] = [];
  const seen = new Set<string>();
  const add = (signal: LayoutSignal) => {
    const key = `${signal.kind}|${signal.selector}`;
    if (seen.has(key)) return;
    seen.add(key);
    signals.push(signal);
  };

  // 1. Viewport zoom / scaling restrictions.
  if (summary.viewportMetaContent) {
    const content = summary.viewportMetaContent.toLowerCase();
    const disablesZoom = /user-scalable\s*=\s*(no|0)/i.test(content);
    const maxScaleMatch = /maximum-scale\s*=\s*([\d.]+)/i.exec(content);
    const maxScale = maxScaleMatch ? parseFloat(maxScaleMatch[1]) : null;
    if (disablesZoom || (maxScale !== null && maxScale <= 1.1)) {
      add({
        kind: 'viewport-meta-restriction',
        selector: 'meta[name="viewport"]',
        detail: `Viewport meta declares "${summary.viewportMetaContent}", which blocks pinch-to-zoom scaling.`,
        metric: summary.viewportMetaContent,
      });
    }
  }

  // 2. Oversized media exceeding parent container or viewport.
  try {
    const mediaEls = Array.from(document.querySelectorAll('img, video, iframe, table, svg')).slice(0, 60);
    for (const node of mediaEls) {
      if (node.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 24) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      const parentStyle = window.getComputedStyle(parent);
      const inScroll = ['auto', 'scroll', 'overlay'].includes(parentStyle.overflowX);
      if (inScroll) continue;
      const parentRect = parent.getBoundingClientRect();
      if (rect.width > window.innerWidth + 4 || (parentRect.width > 40 && rect.width > parentRect.width + 6)) {
        add({
          kind: 'oversized-media',
          selector: buildSelector(node),
          detail: `<${node.tagName.toLowerCase()}> renders at ${Math.round(rect.width)}px wide, exceeding its ${Math.round(parentRect.width)}px container (viewport ${window.innerWidth}px).`,
          metric: `${Math.round(rect.width)}px`,
        });
      }
    }
  } catch {
    /* ignore */
  }

  // 3. Navigation overflow & multi-line wrapping issues.
  try {
    const navs = Array.from(document.querySelectorAll('nav, [role="navigation"]')).slice(0, 10);
    for (const nav of navs) {
      if (nav.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
      const navEl = nav as HTMLElement;
      const navRect = navEl.getBoundingClientRect();
      if (navRect.width < 60 || navRect.height < 16) continue;
      const navCs = window.getComputedStyle(navEl);
      if (navCs.display === 'none' || navCs.visibility === 'hidden') continue;
      if (navEl.scrollWidth > navEl.clientWidth + 6 && navCs.overflowX !== 'auto' && navCs.overflowX !== 'scroll') {
        add({
          kind: 'nav-overflow',
          selector: buildSelector(nav),
          detail: `Navigation container overflows horizontally (${navEl.scrollWidth}px content inside ${navEl.clientWidth}px box).`,
          metric: `${navEl.scrollWidth - navEl.clientWidth}px`,
        });
      } else {
        const navLinks = Array.from(nav.querySelectorAll('a, button')).slice(0, 20);
        const overflowingItem = navLinks.find((item) => {
          const r = item.getBoundingClientRect();
          return r.width > 0 && (r.right > navRect.right + 4 || r.left < navRect.left - 4);
        });
        if (overflowingItem) {
          add({
            kind: 'nav-overflow',
            selector: buildSelector(nav),
            detail: `Navigation item ${buildSelector(overflowingItem)} extends outside the <nav> bounds at ${window.innerWidth}px viewport.`,
          });
        }
      }
    }
  } catch {
    /* ignore */
  }

  // 4. Button text clipping or awkward wrapping + fixed-position responsive risk.
  for (const el of elements) {
    const isBtn = el.tag === 'button' || el.role === 'button';
    if (isBtn && el.rect.width > 0 && el.rect.height > 0) {
      if (
        (el.overflow.clippedX && (el.overflow.scrollWidth ?? 0) > (el.overflow.clientWidth ?? 0) + 4) ||
        (el.text && el.text.length <= 26 && el.rect.height >= 54 && el.rect.width <= 160)
      ) {
        add({
          kind: 'button-wrap-clip',
          selector: el.selector,
          detail: el.overflow.clippedX
            ? `Button label in ${el.selector} overflows its box (${el.overflow.scrollWidth}px vs ${el.overflow.clientWidth}px).`
            : `Button ${el.selector} wraps onto multiple lines inside ${el.rect.width}×${el.rect.height}px dimensions.`,
          metric: `${el.rect.width}x${el.rect.height}`,
        });
      }
    }

    if (el.styles.position === 'fixed') {
      const explicitW = parseFloat(el.styles.inlineWidth || el.styles.attrWidth || el.styles.minWidth || '0');
      const areaRatio = (el.rect.width * el.rect.height) / Math.max(1, window.innerWidth * window.innerHeight);
      if (explicitW >= 480 || areaRatio >= 0.25) {
        add({
          kind: 'fixed-position-risk',
          selector: el.selector,
          detail: `Fixed-positioned <${el.tag}> (${el.rect.width}×${el.rect.height}px) may cover content or overflow on narrower viewports.`,
          metric: `${el.rect.width}x${el.rect.height}`,
        });
      }
    }
  }

  // 5. Responsive media-query gap (only when stylesheets are readable).
  if (
    summary.fixedWidthElements.length >= 2 &&
    summary.responsiveMediaRules === 0 &&
    summary.unreadableStylesheets === 0
  ) {
    add({
      kind: 'media-query-gap',
      selector: 'document',
      detail: `${summary.fixedWidthElements.length} explicit wide fixed-width containers detected, with 0 responsive width media queries in inspected stylesheets.`,
      metric: `${summary.fixedWidthElements.length} fixed`,
    });
  }

  return signals.slice(0, 40);
}

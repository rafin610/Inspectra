// Collects relevant visible elements only — never the whole DOM,
// never input values, tokens, or hidden subtrees.

// NOTE: keep runtime constants local (see scanner.ts) so the built
// content script stays a single self-contained classic script.
const MAX_ELEMENTS = 260;
const MAX_TEXT_LEN = 160;
import { buildSelector, isInteractive, isProbablyVisible, safeText, semanticRole } from './element-scanner';
import { readOverflow, readStyles } from './style-scanner';
import type { ScannedElement } from '../shared/types';

const RELEVANT_SELECTOR = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'button', 'a', 'img', 'iframe', 'video',
  'input', 'select', 'textarea', 'form', 'label',
  'nav', 'header', 'footer', 'main', 'section', 'article', 'aside',
  'ul', 'ol', 'table',
  '[role="button"]', '[role="navigation"]', '[role="dialog"]', '[role="alert"]',
  '[onclick]', '[tabindex]', 'dialog',
  '.card', '[class*="card"]', '.btn', '.button', '.cta', '.hero', '.navbar', '.menu',
].join(',');

function readAncestorOverflow(
  el: Element,
  elOverflow: { x: string; y: string },
  rect: DOMRect,
  styleCache: Map<Element, CSSStyleDeclaration>,
): { clipped: boolean; scrollContainer: boolean; nestedScroll: boolean } {
  let clipped = false;
  let scrollContainer = false;
  let nestedScroll = false;
  const selfScrollsX = elOverflow.x === 'auto' || elOverflow.x === 'scroll' || elOverflow.x === 'overlay';
  const selfScrollsY = elOverflow.y === 'auto' || elOverflow.y === 'scroll' || elOverflow.y === 'overlay';
  let parent = el.parentElement;
  let depth = 0;
  while (parent && depth < 10) {
    depth += 1;
    try {
      const style = styleCache.get(parent) ?? window.getComputedStyle(parent);
      styleCache.set(parent, style);
      const overflowX = style.overflowX;
      const overflowY = style.overflowY;
      const parentScrollsX = overflowX === 'auto' || overflowX === 'scroll' || overflowX === 'overlay';
      const parentScrollsY = overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
      if (parentScrollsX) {
        scrollContainer = true;
      }
      if (
        depth <= 6 &&
        parent.tagName !== 'HTML' &&
        parent.tagName !== 'BODY' &&
        ((selfScrollsX && parentScrollsX) || (selfScrollsY && parentScrollsY))
      ) {
        nestedScroll = true;
      }
      const clipsX = overflowX === 'hidden' || overflowX === 'clip';
      if (clipsX) {
        const parentRect = parent.getBoundingClientRect();
        if (rect.left < parentRect.left - 1 || rect.right > parentRect.right + 1) clipped = true;
      }
    } catch {
      /* detached ancestor */
    }
    parent = parent.parentElement;
  }
  return { clipped, scrollContainer, nestedScroll };
}

export function collectElements(): ScannedElement[] {
  const out: ScannedElement[] = [];
  let nodes: NodeListOf<Element>;
  try {
    nodes = document.querySelectorAll(RELEVANT_SELECTOR);
  } catch {
    return out;
  }
  const ancestorStyles = new Map<Element, CSSStyleDeclaration>();
  let inspected = 0;
  const MAX_INSPECTED = 2200;

  for (const el of Array.from(nodes)) {
    if (out.length >= MAX_ELEMENTS || inspected >= MAX_INSPECTED) break;
    inspected += 1;
    try {
      const htmlEl = el as HTMLElement;
      const computed = window.getComputedStyle(htmlEl);
      const rect = htmlEl.getBoundingClientRect();
      if (!isProbablyVisible(el, computed, rect)) continue;
      const selector = buildSelector(el);
      const parent = el.parentElement ? buildSelector(el.parentElement) : undefined;
      const overflow = readOverflow(el, computed);
      const ancestorOverflow = readAncestorOverflow(el, overflow, rect, ancestorStyles);
      out.push({
        tag: el.tagName.toLowerCase(),
        role: semanticRole(el),
        selector,
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        visible: true,
        text: safeText(el, MAX_TEXT_LEN),
        styles: readStyles(el, computed),
        overflow,
        parentSelector: parent,
        isInteractive: isInteractive(el, computed),
        clippedByAncestor: ancestorOverflow.clipped,
        inScrollContainer: ancestorOverflow.scrollContainer,
        nestedScroll: ancestorOverflow.nestedScroll,
      });
    } catch {
      continue;
    }
  }
  return out;
}

export function collectDomMetrics(): {
  domNodeCount: number;
  maxDomDepth: number;
  blockingHeadScripts: number;
} {
  let domNodeCount = 0;
  let maxDomDepth = 0;
  let blockingHeadScripts = 0;
  try {
    const all = document.getElementsByTagName('*');
    domNodeCount = all.length;
    const step = all.length > 2400 ? Math.ceil(all.length / 1200) : 1;
    for (let i = 0; i < all.length; i += step) {
      let depth = 0;
      let cur: Element | null = all[i];
      while (cur && depth < 48) {
        depth += 1;
        cur = cur.parentElement;
      }
      if (depth > maxDomDepth) maxDomDepth = depth;
    }
    blockingHeadScripts = document.head
      ? document.head.querySelectorAll('script[src]:not([async]):not([defer]):not([type="module"])').length
      : 0;
  } catch {
    /* ignore */
  }
  return { domNodeCount, maxDomDepth, blockingHeadScripts };
}

export function detectFramework(): { name?: string; confidence?: 'high' | 'medium' | 'low' } {
  try {
    const html = document.documentElement.innerHTML.slice(0, 20000);
    if ((window as unknown as { __NEXT_DATA__?: unknown }).__NEXT_DATA__) {
      return { name: 'Next.js (React)', confidence: 'high' };
    }
    if (document.querySelector('[data-reactroot], [data-reactid]')) {
      return { name: 'React', confidence: 'high' };
    }
    if ((window as unknown as { __VUE__?: unknown; Vue?: unknown }).__VUE__ || (window as unknown as { Vue?: unknown }).Vue) {
      return { name: 'Vue', confidence: 'medium' };
    }
    if (document.querySelector('[ng-app], [ng-version], app-root')) {
      return { name: 'Angular', confidence: 'medium' };
    }
    if (document.querySelector('[data-nuxt], #__nuxt')) {
      return { name: 'Nuxt (Vue)', confidence: 'medium' };
    }
    const links = Array.from(document.querySelectorAll('link[href]'))
      .map((l) => l.getAttribute('href') ?? '')
      .join(' ');
    if (/tailwind/i.test(links) || /tailwind/i.test(html)) return { name: 'Tailwind CSS (styling)', confidence: 'low' };
    if (/bootstrap/i.test(links)) return { name: 'Bootstrap (styling)', confidence: 'low' };
    if (/react/i.test(html) && /__react/i.test(html)) return { name: 'React (likely)', confidence: 'low' };
    return {};
  } catch {
    return {};
  }
}

// Frontend-visible accessibility, typography/UX heuristics, and observable performance checks.
// Advisory only — never fabricates Lighthouse scores, CWV, or compliance verdicts.

import type { LayoutSignal, ScannedElement } from '../shared/types';
import { buildSelector } from './element-scanner';

interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseRgba(color: string): RGBA | null {
  const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i.exec(color);
  if (m) {
    const alpha = m[4]
      ? m[4].endsWith('%')
        ? parseFloat(m[4]) / 100
        : parseFloat(m[4])
      : 1;
    return { r: +m[1], g: +m[2], b: +m[3], a: Math.max(0, Math.min(1, alpha)) };
  }
  const hex = /^#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})$/i.exec(color.trim());
  if (!hex) return null;
  let h = hex[1];
  if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
    a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
  };
}

function luminance({ r, g, b }: RGBA): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function composite(top: RGBA, bottom: RGBA): RGBA {
  const alpha = top.a + bottom.a * (1 - top.a);
  if (alpha === 0) return { r: 255, g: 255, b: 255, a: 1 };
  return {
    r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / alpha,
    g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / alpha,
    b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / alpha,
    a: alpha,
  };
}

export function contrastRatio(fg: string, bg: string): number | null {
  const a = parseRgba(fg);
  const b = parseRgba(bg);
  if (!a || !b || a.a < 0.5) return null;
  const composited = composite(a, b);
  const l1 = luminance(composited);
  const l2 = luminance(b);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

function effectiveBackground(el: Element): { color: string; hasImage: boolean } {
  const layers: RGBA[] = [];
  let hasImage = false;
  let cur: Element | null = el;
  let depth = 0;
  while (cur && depth < 8) {
    try {
      const cs = window.getComputedStyle(cur as HTMLElement);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') hasImage = true;
      const color = parseRgba(cs.backgroundColor);
      if (color && color.a > 0) {
        layers.push(color);
        if (color.a >= 0.999) break;
      }
    } catch {
      break;
    }
    cur = cur.parentElement;
    depth += 1;
  }
  let base: RGBA = { r: 255, g: 255, b: 255, a: 1 };
  for (let i = layers.length - 1; i >= 0; i -= 1) base = composite(layers[i], base);
  return { color: `rgba(${Math.round(base.r)}, ${Math.round(base.g)}, ${Math.round(base.b)}, 1)`, hasImage };
}

function directText(el: Element): string {
  let text = '';
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? '';
    if (text.length > 300) break;
  }
  return text.replace(/\s+/g, ' ').trim();
}

function labelText(el: Element): string {
  const ariaLabelledBy = el.getAttribute('aria-labelledby');
  const labelledByText = ariaLabelledBy
    ? ariaLabelledBy
        .split(/\s+/)
        .map((id) => (id ? document.getElementById(id)?.textContent ?? '' : ''))
        .join(' ')
    : '';
  const tag = el.tagName.toLowerCase();
  const associatedLabel =
    tag === 'input' || tag === 'select' || tag === 'textarea'
      ? (() => {
          const id = (el as HTMLInputElement).id;
          if (id) {
            try {
              const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
              if (label) return label.textContent ?? '';
            } catch {
              /* invalid id selector */
            }
          }
          return el.closest('label')?.textContent ?? '';
        })()
      : '';
  return [
    el.getAttribute('aria-label'),
    labelledByText,
    el.getAttribute('title'),
    associatedLabel,
    el.textContent,
    el.querySelector('img[alt]')?.getAttribute('alt'),
  ]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface VisibilityMetrics {
  imagesCount: number;
  imagesMissingDimensions: number;
  imagesMissingLazyLoad: number;
  oversizedImagesCount: number;
  expensiveEffectsCount: number;
}

export function analyzeVisibilitySignals(
  elements: ScannedElement[],
  domMetrics?: { domNodeCount: number; maxDomDepth: number; blockingHeadScripts: number },
): { signals: LayoutSignal[]; metrics: VisibilityMetrics } {
  const signals: LayoutSignal[] = [];
  const seen = new Set<string>();
  const add = (signal: LayoutSignal) => {
    const key = `${signal.kind}|${signal.selector}|${signal.detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    signals.push(signal);
  };

  let imagesCount = 0;
  let imagesMissingDimensions = 0;
  let imagesMissingLazyLoad = 0;
  let oversizedImagesCount = 0;
  let expensiveEffectsCount = 0;

  // 1. Element-level typography, tap targets, readability, expensive effects, and UX heuristics.
  const buttonGroups = new Map<string, ScannedElement[]>();
  const interactiveBoxes: ScannedElement[] = [];

  for (const el of elements) {
    const fs = parseFloat(el.styles.fontSize ?? '');
    if (el.text && !Number.isNaN(fs) && fs > 0 && fs < 12) {
      add({
        kind: 'small-text',
        selector: el.selector,
        detail: `Text renders at ${el.styles.fontSize}, below comfortable reading size.`,
        metric: el.styles.fontSize,
      });
    }

    if (el.tag === 'p' && el.text && el.text.length >= 90 && !Number.isNaN(fs) && fs > 0) {
      const lhPx = parseFloat(el.styles.lineHeight ?? '');
      const ratio = !Number.isNaN(lhPx) && lhPx > 0 ? lhPx / fs : null;
      if (ratio !== null && ratio < 1.18) {
        add({
          kind: 'poor-readability',
          selector: el.selector,
          detail: `Paragraph line-height ratio is tight (~${ratio.toFixed(2)}× at ${fs}px), reducing multi-line legibility.`,
          metric: `${ratio.toFixed(2)}x`,
        });
      } else if (el.rect.width > 920 && fs <= 18) {
        add({
          kind: 'poor-readability',
          selector: el.selector,
          detail: `Paragraph block spans ${el.rect.width}px wide at ${fs}px, creating long eye-tracking lines.`,
          metric: `${el.rect.width}px`,
        });
      }
    }

    if (el.isInteractive && el.rect.width > 0 && el.rect.height > 0) {
      interactiveBoxes.push(el);
      const inlineTextLink = el.tag === 'a' && el.styles.display === 'inline';
      if (!inlineTextLink && (el.rect.width < 24 || el.rect.height < 24)) {
        add({
          kind: 'tiny-tap-target',
          selector: el.selector,
          detail: `Interactive <${el.tag}> is ${el.rect.width}×${el.rect.height}px — smaller than the ~24px minimum tap target.`,
          metric: `${el.rect.width}x${el.rect.height}`,
        });
      }
    }

    if (el.tag === 'button' || el.role === 'button') {
      const key = el.parentSelector ?? 'root';
      if (!buttonGroups.has(key)) buttonGroups.set(key, []);
      buttonGroups.get(key)!.push(el);
    }

    if (
      el.styles.backdropFilter ||
      (el.styles.filter && /blur\(/i.test(el.styles.filter)) ||
      (el.styles.willChange && el.styles.willChange !== 'auto')
    ) {
      expensiveEffectsCount += 1;
    }
  }

  // Button consistency check within same container.
  for (const [parentSel, group] of buttonGroups) {
    if (group.length < 3) continue;
    const heights = group.map((b) => b.rect.height).filter((h) => h > 0);
    if (heights.length < 3) continue;
    const minH = Math.min(...heights);
    const maxH = Math.max(...heights);
    if (maxH - minH >= 12) {
      add({
        kind: 'inconsistent-buttons',
        selector: parentSel,
        detail: `${group.length} buttons inside the same container vary in height from ${minH}px to ${maxH}px.`,
        metric: `${minH}-${maxH}px`,
      });
    }
  }

  // Crowded small interactive targets.
  const smallInteractive = interactiveBoxes.filter(
    (b) => b.rect.width < 36 && b.rect.height < 36 && !(b.tag === 'a' && b.styles.display === 'inline'),
  );
  for (let i = 0; i < smallInteractive.length; i += 1) {
    for (let j = i + 1; j < smallInteractive.length; j += 1) {
      const a = smallInteractive[i];
      const b = smallInteractive[j];
      const dx = Math.max(0, Math.max(a.rect.x, b.rect.x) - Math.min(a.rect.x + a.rect.width, b.rect.x + b.rect.width));
      const dy = Math.max(0, Math.max(a.rect.y, b.rect.y) - Math.min(a.rect.y + a.rect.height, b.rect.y + b.rect.height));
      if (dx < 4 && dy < 4 && (dx > 0 || dy > 0 || (a.rect.y === b.rect.y && dx < 4))) {
        add({
          kind: 'crowded-targets',
          selector: a.selector,
          detail: `Small interactive controls ${a.selector} (${a.rect.width}×${a.rect.height}px) and ${b.selector} are spaced under 4px apart.`,
          metric: `${Math.round(Math.max(dx, dy))}px`,
        });
        break;
      }
    }
  }

  if (expensiveEffectsCount >= 10) {
    add({
      kind: 'expensive-effects',
      selector: 'document',
      detail: `${expensiveEffectsCount} visible elements use backdrop-filter, blur filters, or explicit will-change, which can increase compositing cost.`,
      metric: `${expensiveEffectsCount}`,
    });
  }

  // Visual complexity heuristic (distinct font families, sizes, and border radii).
  const typography = summarizeTypography(elements);
  const visuals = summarizeVisuals(elements);
  if (typography.fontFamilies.length > 4 || typography.fontSizes.length > 11 || visuals.borderRadii.length > 9) {
    add({
      kind: 'visual-complexity',
      selector: 'document',
      detail: `High styling variety observed (${typography.fontFamilies.length} font families, ${typography.fontSizes.length} font sizes, ${visuals.borderRadii.length} border-radius values).`,
      metric: `${typography.fontFamilies.length}f/${typography.fontSizes.length}s`,
    });
  }

  // 2. Contrast checks on live text nodes.
  try {
    const live = document.querySelectorAll('p, h1, h2, h3, h4, h5, h6, span, a, button, li, label, td, th');
    let checked = 0;
    for (const node of Array.from(live)) {
      if (checked >= 70 || signals.filter((signal) => signal.kind === 'low-contrast').length >= 30) break;
      try {
        const htmlEl = node as HTMLElement;
        if (htmlEl.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
        const text = directText(node);
        if (!text || text.length > 300) continue;
        const rect = htmlEl.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        const cs = window.getComputedStyle(htmlEl);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.05) continue;
        const background = effectiveBackground(node);
        if (background.hasImage) continue;
        const ratio = contrastRatio(cs.color, background.color);
        if (ratio === null) continue;
        const fontSize = parseFloat(cs.fontSize);
        const weight = cs.fontWeight === 'bold' ? 700 : parseInt(cs.fontWeight, 10);
        const threshold = fontSize >= 24 || (fontSize >= 18.67 && weight >= 700) ? 3 : 4.5;
        if (ratio < threshold) {
          add({
            kind: 'low-contrast',
            selector: buildSelector(node),
            detail: `Estimated text contrast ratio is ~${ratio.toFixed(2)}:1, below the ${threshold}:1 WCAG AA guideline. Background compositing can affect this estimate.`,
            metric: `${ratio.toFixed(2)}:1`,
          });
        }
        checked += 1;
      } catch {
        continue;
      }
    }
  } catch {
    /* ignore */
  }

  // 3. Image accessibility + dimensions + oversized + lazy-load checks.
  try {
    const imgs = Array.from(document.querySelectorAll('img')).slice(0, 50);
    for (const img of imgs) {
      try {
        if (img.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
        const rect = img.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        imagesCount += 1;
        const sel = buildSelector(img);
        const role = (img.getAttribute('role') ?? '').toLowerCase();
        const hiddenA11y = role === 'presentation' || role === 'none' || img.getAttribute('aria-hidden') === 'true';
        if (!hiddenA11y && !img.hasAttribute('alt')) {
          add({
            kind: 'missing-alt',
            selector: sel,
            detail: 'Visible image is missing the alt attribute. Verify whether it is informative or decorative before adding alternative text.',
          });
        }
        if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) {
          add({
            kind: 'broken-image',
            selector: sel,
            detail: 'Visible image completed loading with zero intrinsic width; its resource may be broken.',
          });
        }
        if (img.complete && img.naturalWidth >= 420 && rect.width >= 30 && rect.height >= 30) {
          if (img.naturalWidth > rect.width * 2.4 && img.naturalHeight > rect.height * 2.4) {
            oversizedImagesCount += 1;
            add({
              kind: 'oversized-image',
              selector: sel,
              detail: `Image intrinsic size (${img.naturalWidth}×${img.naturalHeight}px) is over 2.4× larger than rendered size (${Math.round(rect.width)}×${Math.round(rect.height)}px).`,
              metric: `${img.naturalWidth}x${img.naturalHeight}`,
            });
          }
        }
        const cs = window.getComputedStyle(img);
        const hasDims = img.hasAttribute('width') && img.hasAttribute('height');
        const hasAspect = Boolean(cs.aspectRatio && cs.aspectRatio !== 'auto');
        if (rect.width >= 64 && rect.height >= 64 && !hasDims && !hasAspect) {
          imagesMissingDimensions += 1;
          add({
            kind: 'missing-image-dimensions',
            selector: sel,
            detail: `Image (${Math.round(rect.width)}×${Math.round(rect.height)}px) omits width/height attributes and CSS aspect-ratio.`,
            metric: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
          });
        }
        if (
          rect.top > window.innerHeight * 1.15 &&
          rect.width >= 80 &&
          rect.height >= 60 &&
          img.getAttribute('loading')?.toLowerCase() !== 'lazy'
        ) {
          imagesMissingLazyLoad += 1;
          add({
            kind: 'missing-lazy-load',
            selector: sel,
            detail: `Below-the-fold image (top ${Math.round(rect.top)}px vs viewport ${window.innerHeight}px) does not set loading="lazy".`,
            metric: `${Math.round(rect.top)}px`,
          });
        }
      } catch {
        continue;
      }
    }
  } catch {
    /* ignore */
  }

  // 4. Form labels & input descriptions.
  try {
    const inputs = Array.from(document.querySelectorAll('input, select, textarea')).slice(0, 40);
    for (const input of inputs) {
      try {
        if (input.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
        const htmlEl = input as HTMLElement;
        const rect = htmlEl.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        const type = (input as HTMLInputElement).type?.toLowerCase();
        if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type ?? '')) continue;
        const sel = buildSelector(input);
        const labelled = Boolean(labelText(input));
        if (!labelled) {
          add({
            kind: 'missing-label',
            selector: sel,
            detail: 'Visible form field has no associated label, aria-label, aria-labelledby, or title. Placeholder text alone is not a robust label.',
          });
        }
        const needsGuidance =
          type === 'password' ||
          input.hasAttribute('pattern') ||
          input.getAttribute('aria-invalid') === 'true';
        const hasDesc = Boolean(
          input.getAttribute('aria-describedby') ||
          input.getAttribute('aria-errormessage') ||
          input.getAttribute('title'),
        );
        if (needsGuidance && !hasDesc) {
          add({
            kind: 'missing-input-description',
            selector: sel,
            detail: `Constrained or invalid <${input.tagName.toLowerCase()}> (${type || 'field'}) has no aria-describedby or aria-errormessage linking helper text.`,
          });
        }
      } catch {
        continue;
      }
    }
  } catch {
    /* ignore */
  }

  // 5. Document lang, headings, hierarchy, landmarks, navigation, controls, ARIA, keyboard access.
  try {
    if (!document.documentElement.lang.trim()) {
      add({
        kind: 'missing-lang',
        selector: 'html',
        detail: 'The document root has no valid lang attribute, so assistive technology may use the wrong pronunciation rules.',
      });
    }

    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6')).slice(0, 50);
    let previousLevel = 0;
    let h1Count = 0;
    let minH1Size: number | null = null;
    let maxH2Size: number | null = null;
    let visibleHeadings = 0;
    for (const heading of headings) {
      let cs: CSSStyleDeclaration | null = null;
      try {
        if (heading.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
        if (heading.closest('[aria-hidden="true"]')) continue;
        cs = window.getComputedStyle(heading);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      } catch {
        /* keep the heading */
      }
      visibleHeadings += 1;
      const level = Number(heading.tagName.slice(1));
      const size = cs ? parseFloat(cs.fontSize) : NaN;
      if (level === 1) {
        h1Count += 1;
        if (!Number.isNaN(size) && (minH1Size === null || size < minH1Size)) minH1Size = size;
      } else if (level === 2 && !Number.isNaN(size)) {
        if (maxH2Size === null || size > maxH2Size) maxH2Size = size;
      }
      if (previousLevel && level > previousLevel + 1) {
        add({
          kind: 'heading-order',
          selector: buildSelector(heading),
          detail: `Heading order skips from level ${previousLevel} to level ${level}.`,
        });
      }
      previousLevel = level;
    }

    if (visibleHeadings >= 3 && h1Count === 0) {
      add({
        kind: 'poor-hierarchy',
        selector: 'body',
        detail: `${visibleHeadings} visible headings detected, but no visible <h1> establishes the primary page title.`,
      });
    } else if (h1Count >= 3) {
      add({
        kind: 'poor-hierarchy',
        selector: 'body',
        detail: `${h1Count} visible <h1> headings exist on the page, which can blur primary topic hierarchy.`,
        metric: `${h1Count}x h1`,
      });
    } else if (minH1Size !== null && maxH2Size !== null && maxH2Size >= minH1Size + 4) {
      add({
        kind: 'poor-hierarchy',
        selector: 'h2',
        detail: `An <h2> renders larger (${Math.round(maxH2Size)}px) than the primary <h1> (${Math.round(minH1Size)}px), inverting visual hierarchy.`,
        metric: `${Math.round(maxH2Size)}px vs ${Math.round(minH1Size)}px`,
      });
    }

    if (!document.querySelector('main, [role="main"]')) {
      add({
        kind: 'missing-landmark',
        selector: 'body',
        detail: 'No main landmark was found in the rendered document.',
      });
    }

    // Navigation complexity check.
    const navs = Array.from(document.querySelectorAll('nav, [role="navigation"]')).slice(0, 6);
    for (const nav of navs) {
      if (nav.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
      const items = Array.from(nav.querySelectorAll('a, button')).filter((item) => {
        const r = item.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      if (items.length > 12) {
        add({
          kind: 'nav-complexity',
          selector: buildSelector(nav),
          detail: `Navigation region contains ${items.length} visible links/buttons, which may feel overwhelming to scan.`,
          metric: `${items.length} items`,
        });
      }
    }

    // Interactive controls, empty links/buttons, ARIA, and keyboard accessibility.
    const controls = Array.from(
      document.querySelectorAll('button,a[href],[role="button"],input:not([type="hidden"]),select,textarea,summary'),
    ).slice(0, 140);
    for (const control of controls) {
      try {
        if (control.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
        const rect = control.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const tag = control.tagName.toLowerCase();
        const sel = buildSelector(control);
        if (tag === 'input') {
          const type = (control as HTMLInputElement).type?.toLowerCase() ?? 'text';
          if (['submit', 'button', 'reset', 'image'].includes(type)) continue;
        }
        const name = labelText(control);
        if (!name) {
          if (tag === 'button' || tag === 'a') {
            add({
              kind: 'empty-link-button',
              selector: sel,
              detail: `<${tag}> has no visible text, aria-label, aria-labelledby, or image alt text.`,
            });
          } else {
            add({
              kind: 'missing-name',
              selector: sel,
              detail: `Interactive <${tag}> has no detectable accessible name.`,
            });
          }
        }
        if (tag === 'a') {
          const href = (control.getAttribute('href') ?? '').trim().toLowerCase();
          if (href === '#' || href.startsWith('javascript:')) {
            add({
              kind: 'empty-link-button',
              selector: sel,
              detail: `Anchor uses placeholder href="${href.slice(0, 24)}" without a true destination; use <button> for in-page actions.`,
            });
          }
        }
        const hiddenAncestor = control.closest('[aria-hidden="true"]');
        if (hiddenAncestor && (control as HTMLElement).tabIndex >= 0) {
          add({
            kind: 'aria-hidden-focusable',
            selector: sel,
            detail: 'Focusable control is inside an aria-hidden="true" subtree, so keyboard and screen-reader users get different experiences.',
          });
        }
        if (control.querySelector('button,a[href],input:not([type="hidden"]),select,textarea,[role="button"]')) {
          add({
            kind: 'nested-interactive',
            selector: sel,
            detail: 'Interactive element contains another interactive control; verify keyboard and accessibility-tree behavior.',
          });
        }
      } catch {
        continue;
      }
    }

    // Non-semantic clickable elements lacking keyboard access + positive tabindex + suspicious ARIA.
    const clickableDivs = Array.from(document.querySelectorAll('div[onclick], span[onclick], li[onclick], p[onclick], img[onclick], div[class*="btn"], div[class*="card"]')).slice(0, 60);
    for (const node of clickableDivs) {
      if (node.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
      if (node.closest('a[href], button')) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12) continue;
      const cs = window.getComputedStyle(node);
      const looksClickable = node.hasAttribute('onclick') || cs.cursor === 'pointer';
      if (!looksClickable) continue;
      const hasTabindex = node.hasAttribute('tabindex');
      const role = node.getAttribute('role');
      if (!hasTabindex || !role) {
        add({
          kind: 'keyboard-inaccessible',
          selector: buildSelector(node),
          detail: `Clickable <${node.tagName.toLowerCase()}> (${node.hasAttribute('onclick') ? 'onclick' : 'cursor: pointer'}) is missing ${!hasTabindex ? 'tabindex="0"' : 'semantic role'} for keyboard activation.`,
        });
      }
    }

    const tabindexed = Array.from(document.querySelectorAll('[tabindex]')).slice(0, 60);
    for (const node of tabindexed) {
      if (node.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
      const raw = parseInt(node.getAttribute('tabindex') ?? '0', 10);
      if (!Number.isNaN(raw) && raw > 0) {
        add({
          kind: 'positive-tabindex',
          selector: buildSelector(node),
          detail: `Element declares tabindex="${raw}", overriding natural DOM focus order.`,
          metric: `tabindex=${raw}`,
        });
      }
    }

    const ariaNodes = Array.from(document.querySelectorAll('[aria-labelledby], [aria-describedby], [aria-label], [role]')).slice(0, 100);
    for (const node of ariaNodes) {
      if (node.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
      const tag = node.tagName.toLowerCase();
      const sel = buildSelector(node);
      const refIds = [
        ...(node.getAttribute('aria-labelledby') ?? '').split(/\s+/),
        ...(node.getAttribute('aria-describedby') ?? '').split(/\s+/),
      ].filter(Boolean);
      const missingRef = refIds.find((id) => !document.getElementById(id));
      if (missingRef) {
        add({
          kind: 'suspicious-aria',
          selector: sel,
          detail: `ARIA attribute references nonexistent element id "${missingRef}".`,
        });
        continue;
      }
      const role = (node.getAttribute('role') ?? '').toLowerCase();
      const redundantMap: Record<string, string> = {
        button: 'button',
        nav: 'navigation',
        main: 'main',
        header: 'banner',
        footer: 'contentinfo',
      };
      if (role && redundantMap[tag] === role) {
        add({
          kind: 'suspicious-aria',
          selector: sel,
          detail: `<${tag}> declares redundant role="${role}" already implied by the native HTML element.`,
        });
      } else if ((tag === 'div' || tag === 'span') && node.hasAttribute('aria-label') && !role) {
        add({
          kind: 'suspicious-aria',
          selector: sel,
          detail: `Generic <${tag}> sets aria-label without a semantic role; screen readers frequently ignore aria-label on roleless containers.`,
        });
      }
    }

    // Broken in-page anchor links.
    for (const anchor of Array.from(document.querySelectorAll('a[href]')).slice(0, 80)) {
      try {
        const rawHref = anchor.getAttribute('href') ?? '';
        if (rawHref.startsWith('#')) {
          const rawId = rawHref.slice(1);
          if (!rawId) continue;
          let id = rawId;
          try {
            id = decodeURIComponent(rawId);
          } catch {
            /* keep raw id */
          }
          if (!document.getElementById(id)) {
            add({
              kind: 'broken-link',
              selector: buildSelector(anchor),
              detail: 'In-page link points to an element id that does not exist in the current document.',
            });
          }
        }
      } catch {
        continue;
      }
    }
  } catch {
    /* Unsupported or malformed page markup is skipped; findings remain advisory. */
  }

  // 6. DOM complexity & synchronous blocking head scripts (from real DOM counts).
  if (domMetrics) {
    if (domMetrics.domNodeCount > 1500 || domMetrics.maxDomDepth > 24) {
      add({
        kind: 'excessive-dom',
        selector: 'document',
        detail: `Document contains ${domMetrics.domNodeCount} DOM nodes with max nesting depth ${domMetrics.maxDomDepth}, which can increase style/layout work.`,
        metric: `${domMetrics.domNodeCount} nodes`,
      });
    }
    if (domMetrics.blockingHeadScripts > 0) {
      add({
        kind: 'blocking-script',
        selector: 'head',
        detail: `${domMetrics.blockingHeadScripts} external <script> tag(s) in <head> lack async, defer, or type="module", potentially delaying initial parsing.`,
        metric: `${domMetrics.blockingHeadScripts}`,
      });
    }
  }

  return {
    signals: signals.slice(0, 120),
    metrics: {
      imagesCount,
      imagesMissingDimensions,
      imagesMissingLazyLoad,
      oversizedImagesCount,
      expensiveEffectsCount,
    },
  };
}

export function summarizeTypography(elements: ScannedElement[]) {
  const headingOrder: string[] = [];
  const families = new Set<string>();
  const sizes = new Set<string>();
  let minBody: number | null = null;
  for (const el of elements) {
    if (/^h[1-4]$/.test(el.tag)) headingOrder.push(el.tag.toUpperCase());
    const fam = el.styles.fontFamily;
    if (fam) fam.split(',')[0]?.trim() && families.add(fam.split(',')[0].trim().replace(/["']/g, ''));
    if (el.styles.fontSize) sizes.add(el.styles.fontSize);
    if (el.tag === 'p') {
      const v = parseFloat(el.styles.fontSize ?? '');
      if (!Number.isNaN(v) && v > 0 && (minBody === null || v < minBody)) minBody = v;
    }
  }
  return {
    headingOrder: headingOrder.slice(0, 20),
    fontFamilies: [...families].slice(0, 8),
    fontSizes: [...sizes].slice(0, 14),
    minBodySize: minBody,
  };
}

export function summarizeVisuals(elements: ScannedElement[]) {
  const colors = new Set<string>();
  const radii = new Set<string>();
  const shadows = new Set<string>();
  for (const el of elements) {
    if (el.styles.color) colors.add(el.styles.color);
    if (el.styles.backgroundColor) colors.add(el.styles.backgroundColor);
    if (el.styles.borderRadius && el.styles.borderRadius !== '0px') radii.add(el.styles.borderRadius);
    if (el.styles.boxShadow) shadows.add(el.styles.boxShadow);
  }
  return {
    colors: [...colors].slice(0, 16),
    borderRadii: [...radii].slice(0, 12),
    shadows: [...shadows].slice(0, 8),
  };
}

export function detectClutter(elements: ScannedElement[]): { selector: string; reason: string }[] {
  const out: { selector: string; reason: string }[] = [];
  try {
    const ctaCounts = new Map<string, number>();
    for (const el of elements) {
      if ((el.tag === 'button' || (el.tag === 'a' && el.isInteractive)) && el.text) {
        const key = el.text.toLowerCase().slice(0, 40);
        if (key.length >= 3) ctaCounts.set(key, (ctaCounts.get(key) ?? 0) + 1);
      }
    }
    for (const [text, count] of ctaCounts) {
      if (count >= 3) {
        out.push({ selector: `cta:"${text}"`, reason: `Identical call-to-action “${text}” appears ${count}× — verify whether all instances are needed.` });
      }
    }
    const icons = document.querySelectorAll('svg[aria-hidden="true"], i[class*="icon"]');
    if (icons.length > 25) {
      out.push({ selector: 'icons', reason: `${icons.length} decorative icons detected — page may be visually noisy.` });
    }
  } catch {
    /* ignore */
  }
  return out.slice(0, 10);
}

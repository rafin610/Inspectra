// Frontend-visible accessibility + typography/visual pattern helpers.
// Advisory only — never a compliance verdict.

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
  // Walk ancestors, blending translucent layers over the nearest opaque one.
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

export function analyzeVisibilitySignals(elements: ScannedElement[]): LayoutSignal[] {
  const signals: LayoutSignal[] = [];
  const seen = new Set<string>();
  const add = (signal: LayoutSignal) => {
    const key = `${signal.kind}|${signal.selector}|${signal.detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    signals.push(signal);
  };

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
    if (el.isInteractive && el.rect.width > 0 && el.rect.height > 0) {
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
  }

  // Contrast, image, and form checks need live DOM access.
  try {
    const live = document.querySelectorAll('p, h1, h2, h3, h4, h5, h6, span, a, button, li, label, td, th');
    let checked = 0;
    for (const node of Array.from(live)) {
      if (checked >= 60 || signals.filter((signal) => signal.kind === 'low-contrast').length >= 30) break;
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
        if (background.hasImage) continue; // cannot reliably estimate image compositing
        const ratio = contrastRatio(cs.color, background.color);
        if (ratio === null) continue;
        const fontSize = parseFloat(cs.fontSize);
        const weight = cs.fontWeight === 'bold' ? 700 : parseInt(cs.fontWeight, 10);
        const threshold = fontSize >= 24 || (fontSize >= 18.67 && weight >= 700) ? 3 : 4.5;
        if (ratio < threshold) {
          add({
            kind: 'low-contrast',
            selector: buildSelector(node),
            detail: `Estimated text contrast ratio is ~${ratio.toFixed(2)}:1, below the ${threshold}:1 WCAG AA text guideline. Background compositing can affect this estimate.`,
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

  try {
    const imgs = Array.from(document.querySelectorAll('img')).slice(0, 40);
    for (const img of imgs) {
      try {
        if (img.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
        const rect = img.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        const role = (img.getAttribute('role') ?? '').toLowerCase();
        if (role === 'presentation' || role === 'none' || img.getAttribute('aria-hidden') === 'true') continue;
        if (!img.hasAttribute('alt')) {
          add({
            kind: 'missing-alt',
            selector: buildSelector(img),
            detail: 'Visible image is missing the alt attribute. Verify whether it is informative or decorative before adding alternative text.',
          });
        }
        if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) {
          add({
            kind: 'broken-image',
            selector: buildSelector(img),
            detail: 'Visible image has completed loading with no intrinsic width; its image resource may be broken.',
          });
        }
      } catch {
        continue;
      }
    }
  } catch {
    /* ignore */
  }

  try {
    const inputs = Array.from(document.querySelectorAll('input, select, textarea')).slice(0, 30);
    for (const input of inputs) {
      try {
        const htmlEl = input as HTMLElement;
        const rect = htmlEl.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        const type = (input as HTMLInputElement).type?.toLowerCase();
        if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type ?? '')) continue;
        const labelled = Boolean(labelText(input));
        if (!labelled) {
          add({
            kind: 'missing-label',
            selector: buildSelector(input),
            detail: 'Visible form field has no associated label, aria-label, aria-labelledby, or title. Placeholder text alone is not a robust label.',
          });
        }
      } catch {
        continue;
      }
    }
  } catch {
    /* ignore */
  }

  try {
    if (!document.documentElement.lang.trim()) {
      add({
        kind: 'missing-lang',
        selector: 'html',
        detail: 'The document root has no valid lang attribute, so assistive technology may use the wrong pronunciation rules.',
      });
    }

    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6'));
    let previousLevel = 0;
    for (const heading of headings.slice(0, 40)) {
      try {
        if (heading.closest('[aria-hidden="true"]')) continue;
        const cs = window.getComputedStyle(heading);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      } catch {
        /* keep the heading */
      }
      const level = Number(heading.tagName.slice(1));
      if (previousLevel && level > previousLevel + 1) {
        add({
          kind: 'heading-order',
          selector: buildSelector(heading),
          detail: `Heading order skips from level ${previousLevel} to level ${level}.`,
        });
      }
      previousLevel = level;
    }

    if (!document.querySelector('main, [role="main"]')) {
      add({
        kind: 'missing-landmark',
        selector: 'body',
        detail: 'No main landmark was found in the rendered document.',
      });
    }

    const controls = Array.from(
      document.querySelectorAll('button,a[href],[role="button"],input:not([type="hidden"]),select,textarea,summary'),
    ).slice(0, 120);
    for (const control of controls) {
      try {
        if (control.closest('#inspectra-floating-overlay-host, #inspectra-issue-marker-layer')) continue;
        const tag = control.tagName.toLowerCase();
        if (tag === 'input') {
          const type = (control as HTMLInputElement).type?.toLowerCase() ?? 'text';
          // Native button inputs take their accessible name from value/defaults.
          if (['submit', 'button', 'reset', 'image'].includes(type)) continue;
        }
        const name = labelText(control);
        if (!name) {
          add({
            kind: 'missing-name',
            selector: buildSelector(control),
            detail: `Interactive <${tag}> has no detectable accessible name.`,
          });
        }
        const hiddenAncestor = control.closest('[aria-hidden="true"]');
        if (hiddenAncestor && (control as HTMLElement).tabIndex >= 0) {
          add({
            kind: 'aria-hidden-focusable',
            selector: buildSelector(control),
            detail: 'Focusable control is inside an aria-hidden="true" subtree, so keyboard and screen-reader users get different experiences.',
          });
        }
        if (control.querySelector('button,a[href],input:not([type="hidden"]),select,textarea,[role="button"]')) {
          add({
            kind: 'nested-interactive',
            selector: buildSelector(control),
            detail: 'Interactive element contains another interactive control; verify keyboard and accessibility-tree behavior.',
          });
        }
      } catch {
        continue;
      }
    }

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
            /* keep the raw id */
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

  return signals.slice(0, 80);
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
    fontSizes: [...sizes].slice(0, 12),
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
    if (el.styles.borderRadius) radii.add(el.styles.borderRadius);
    if (el.styles.boxShadow) shadows.add(el.styles.boxShadow);
  }
  return {
    colors: [...colors].slice(0, 16),
    borderRadii: [...radii].slice(0, 10),
    shadows: [...shadows].slice(0, 8),
  };
}

export function detectClutter(elements: ScannedElement[]): { selector: string; reason: string }[] {
  const out: { selector: string; reason: string }[] = [];
  try {
    // Duplicate CTA text.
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
    // Excessive decorative icons (aria-hidden svg/i).
    const icons = document.querySelectorAll('svg[aria-hidden="true"], i[class*="icon"]');
    if (icons.length > 25) {
      out.push({ selector: 'icons', reason: `${icons.length} decorative icons detected — page may be visually noisy.` });
    }
  } catch {
    /* ignore */
  }
  return out.slice(0, 10);
}

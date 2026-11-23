// Reads a narrow, meaningful subset of computed styles.
// Patterns (not every diff) are what the AI reasons about downstream.

const STYLE_PROPS = [
  'fontSize',
  'fontWeight',
  'lineHeight',
  'color',
  'backgroundColor',
  'borderTopWidth',
  'borderTopStyle',
  'borderTopColor',
  'borderRadius',
  'boxShadow',
  'paddingTop',
  'paddingRight',
  'marginTop',
  'width',
  'minWidth',
  'maxWidth',
  'height',
  'display',
  'position',
  'overflowX',
  'overflowY',
] as const;

const DEFAULTY: Record<string, string> = {
  boxShadow: 'none',
  borderTopStyle: 'none',
  minWidth: '0px',
  maxWidth: 'none',
};

export function readStyles(el: Element, providedStyle?: CSSStyleDeclaration): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const cs = providedStyle ?? window.getComputedStyle(el as HTMLElement);
    for (const prop of STYLE_PROPS) {
      const v = cs[prop as keyof CSSStyleDeclaration] as unknown as string;
      if (typeof v !== 'string' || v === '') continue;
      if (DEFAULTY[prop] === v) continue;
      // Skip default transparent backgrounds to keep payload compact.
      if (prop === 'backgroundColor' && (v === 'rgba(0, 0, 0, 0)' || v === 'transparent')) continue;
      out[prop] = v;
    }
    // Computed width is almost always a resolved pixel value, even for fluid
    // layouts. Preserve explicit author widths for honest fixed-width checks.
    const inlineWidth = (el as HTMLElement).style?.width;
    if (inlineWidth) out.inlineWidth = inlineWidth;
    const attrWidth = el.getAttribute('width');
    if (attrWidth && /^\d+(?:\.\d+)?(?:px)?$/.test(attrWidth.trim())) out.attrWidth = attrWidth.trim();
  } catch {
    /* ignore — element may be detached */
  }
  return out;
}

export function readOverflow(el: Element, providedStyle?: CSSStyleDeclaration): {
  x: string;
  y: string;
  clipped: boolean;
} {
  try {
    const htmlEl = el as HTMLElement;
    const cs = providedStyle ?? window.getComputedStyle(htmlEl);
    const x = cs.overflowX || 'visible';
    const y = cs.overflowY || 'visible';
    let clipped = false;
    try {
      const clipsX = x === 'hidden' || x === 'clip';
      const clipsY = y === 'hidden' || y === 'clip';
      clipped =
        (clipsX && htmlEl.scrollWidth > htmlEl.clientWidth + 2) ||
        (clipsY && htmlEl.scrollHeight > htmlEl.clientHeight + 2);
    } catch {
      clipped = false;
    }
    return { x, y, clipped };
  } catch {
    return { x: 'visible', y: 'visible', clipped: false };
  }
}

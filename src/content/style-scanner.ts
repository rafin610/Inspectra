// Reads a narrow, meaningful subset of computed styles.
// Patterns (not every diff) are what both the local engine and AI reason about.

const STYLE_PROPS = [
  'fontSize',
  'fontFamily',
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
  'paddingBottom',
  'paddingLeft',
  'marginTop',
  'gap',
  'width',
  'minWidth',
  'maxWidth',
  'height',
  'display',
  'position',
  'zIndex',
  'aspectRatio',
  'backdropFilter',
  'filter',
  'willChange',
  'whiteSpace',
  'textOverflow',
  'flexWrap',
  'overflowX',
  'overflowY',
] as const;

const DEFAULTY: Record<string, string> = {
  boxShadow: 'none',
  borderTopStyle: 'none',
  minWidth: '0px',
  maxWidth: 'none',
  zIndex: 'auto',
  aspectRatio: 'auto',
  backdropFilter: 'none',
  filter: 'none',
  willChange: 'auto',
  whiteSpace: 'normal',
  textOverflow: 'clip',
  flexWrap: 'nowrap',
  gap: 'normal',
};

export function readStyles(el: Element, providedStyle?: CSSStyleDeclaration): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const cs = providedStyle ?? window.getComputedStyle(el as HTMLElement);
    for (const prop of STYLE_PROPS) {
      const v = cs[prop as keyof CSSStyleDeclaration] as unknown as string;
      if (typeof v !== 'string' || v === '') continue;
      if (DEFAULTY[prop] === v) continue;
      if (prop === 'backgroundColor' && (v === 'rgba(0, 0, 0, 0)' || v === 'transparent')) continue;
      if (prop === 'backdropFilter' && v === 'none') continue;
      out[prop] = v;
    }
    const inlineWidth = (el as HTMLElement).style?.width;
    if (inlineWidth) out.inlineWidth = inlineWidth;
    const attrWidth = el.getAttribute('width');
    if (attrWidth && /^\d+(?:\.\d+)?(?:px)?$/.test(attrWidth.trim())) out.attrWidth = attrWidth.trim();
    const attrHeight = el.getAttribute('height');
    if (attrHeight && /^\d+(?:\.\d+)?(?:px)?$/.test(attrHeight.trim())) out.attrHeight = attrHeight.trim();
    if (el.tagName === 'IMG') {
      const loading = el.getAttribute('loading');
      if (loading) out.loading = loading;
    }
  } catch {
    /* ignore — element may be detached */
  }
  return out;
}

export function readOverflow(el: Element, providedStyle?: CSSStyleDeclaration): {
  x: string;
  y: string;
  clipped: boolean;
  clippedX: boolean;
  clippedY: boolean;
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
} {
  try {
    const htmlEl = el as HTMLElement;
    const cs = providedStyle ?? window.getComputedStyle(htmlEl);
    const x = cs.overflowX || 'visible';
    const y = cs.overflowY || 'visible';
    const scrollWidth = htmlEl.scrollWidth || 0;
    const clientWidth = htmlEl.clientWidth || 0;
    const scrollHeight = htmlEl.scrollHeight || 0;
    const clientHeight = htmlEl.clientHeight || 0;
    let clippedX = false;
    let clippedY = false;
    try {
      const clipsX = x === 'hidden' || x === 'clip';
      const clipsY = y === 'hidden' || y === 'clip';
      clippedX = clipsX && clientWidth > 0 && scrollWidth > clientWidth + 2;
      clippedY = clipsY && clientHeight > 0 && scrollHeight > clientHeight + 6;
    } catch {
      clippedX = false;
      clippedY = false;
    }
    return {
      x,
      y,
      clipped: clippedX || clippedY,
      clippedX,
      clippedY,
      scrollWidth,
      clientWidth,
      scrollHeight,
      clientHeight,
    };
  } catch {
    return {
      x: 'visible',
      y: 'visible',
      clipped: false,
      clippedX: false,
      clippedY: false,
      scrollWidth: 0,
      clientWidth: 0,
      scrollHeight: 0,
      clientHeight: 0,
    };
  }
}

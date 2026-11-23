// Builds short, stable CSS selectors without leaking page internals.
// Never includes input values — selectors only.

function cssEscapeIdent(value: string): string {
  // CSS.escape handles leading digits and special characters correctly.
  try {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  } catch {
    /* fall back below */
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}

let selectorCache = new WeakMap<Element, string>();

/** Call before a fresh scan so DOM changes cannot leave stale selectors. */
export function resetSelectorCache(): void {
  selectorCache = new WeakMap<Element, string>();
}

export function buildSelector(el: Element): string {
  const cached = selectorCache.get(el);
  if (cached) return cached;
  try {
    const matchesOnlyElement = (selector: string) => {
      try {
        const matches = document.querySelectorAll(selector);
        return matches.length === 1 && matches[0] === el;
      } catch {
        return false;
      }
    };

    let result = '';
    if (el.id) {
      const idSelector = `#${cssEscapeIdent(el.id)}`;
      if (matchesOnlyElement(idSelector)) result = idSelector;
    }

    const tag = el.tagName.toLowerCase();
    const classList = Array.from((el as HTMLElement).classList ?? [])
      .filter(Boolean)
      .slice(0, 2)
      .map((className) => `.${cssEscapeIdent(className)}`)
      .join('');
    const simpleSelector = `${tag}${classList}`;
    if (!result && classList && matchesOnlyElement(simpleSelector)) result = simpleSelector;

    if (!result) {
      const parts: string[] = [];
      let current: Element | null = el;
      let guard = 0;
      while (current && guard < 40) {
        guard += 1;
        const currentElement: Element = current;
        const currentTag = currentElement.tagName.toLowerCase();
        const parentElement: HTMLElement | null = currentElement.parentElement;
        if (currentElement.id) {
          const idSelector = `#${cssEscapeIdent(currentElement.id)}`;
          if (matchesOnlyElement(idSelector)) {
            parts.unshift(idSelector);
            break;
          }
        }
        if (parentElement) {
          const sameTagSiblings = Array.from(parentElement.children).filter(
            (sibling: Element) => sibling.tagName === currentElement.tagName,
          );
          const index = sameTagSiblings.indexOf(currentElement) + 1;
          parts.unshift(`${currentTag}:nth-of-type(${index})`);
        } else {
          parts.unshift(currentTag);
        }
        current = parentElement;
      }

      const path = parts.join(' > ');
      result = path || simpleSelector;
    }

    selectorCache.set(el, result);
    return result;
  } catch {
    return el.tagName.toLowerCase();
  }
}

export function isProbablyVisible(
  el: Element,
  style?: CSSStyleDeclaration,
  rect?: DOMRect,
): boolean {
  try {
    if (
      el.closest('#inspectra-floating-overlay-host') ||
      el.closest('#inspectra-minimized-btn') ||
      el.closest('#inspectra-issue-marker-layer') ||
      el.closest('#inspectra-scan-indicator')
    ) {
      return false;
    }
    const htmlEl = el as HTMLElement;
    const computed = style ?? window.getComputedStyle(htmlEl);
    if (computed.display === 'none' || computed.visibility === 'hidden') return false;
    if (parseFloat(computed.opacity || '1') <= 0.05) return false;
    const box = rect ?? htmlEl.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) return false;
    // Within (or near) the viewport — allow below-the-fold content.
    if (box.bottom < -200 || box.top > window.innerHeight * 4 + 2000) return false;
    if (box.right < 0 || box.left > window.innerWidth + 400) return false;
    return true;
  } catch {
    return false;
  }
}

export function safeText(el: Element, maxLen: number): string | undefined {
  try {
    const tag = el.tagName.toLowerCase();
    // Privacy: never extract values from sensitive fields.
    if (tag === 'input') {
      const type = (el as HTMLInputElement).type?.toLowerCase() ?? 'text';
      if (['password', 'email', 'tel', 'number', 'hidden'].includes(type)) return undefined;
      const v = (el as HTMLInputElement).placeholder || (el as HTMLInputElement).ariaLabel || '';
      return v ? v.slice(0, maxLen) : undefined;
    }
    if (tag === 'textarea' || tag === 'select') return undefined;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return undefined;
    return text.slice(0, maxLen);
  } catch {
    return undefined;
  }
}

export function semanticRole(el: Element): string | undefined {
  try {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (el as HTMLInputElement).type?.toLowerCase() ?? 'text';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
      if (type === 'search') return 'searchbox';
      return 'textbox';
    }
    const map: Record<string, string> = {
      button: 'button',
      a: 'link',
      nav: 'navigation',
      main: 'main',
      header: 'banner',
      footer: 'contentinfo',
      form: 'form',
      select: 'combobox',
      textarea: 'textbox',
      h1: 'heading',
      h2: 'heading',
      h3: 'heading',
      img: 'img',
      dialog: 'dialog',
      table: 'table',
      ul: 'list',
      ol: 'list',
    };
    return map[tag];
  } catch {
    return undefined;
  }
}

export function isInteractive(el: Element, style?: CSSStyleDeclaration): boolean {
  const tag = el.tagName.toLowerCase();
  if (['button', 'a', 'input', 'select', 'textarea', 'summary'].includes(tag)) return true;
  if (el.hasAttribute('onclick') || el.hasAttribute('tabindex') || el.hasAttribute('contenteditable')) return true;
  try {
    if ((el as HTMLElement).isContentEditable) return true;
    const computed = style ?? window.getComputedStyle(el as HTMLElement);
    if (computed.cursor === 'pointer') return true;
  } catch {
    /* ignore */
  }
  const role = el.getAttribute('role');
  return [
    'button', 'link', 'tab', 'checkbox', 'radio', 'switch', 'menuitem', 'option', 'combobox', 'treeitem',
  ].includes(role ?? '');
}

// Screenshot capture runs in the extension (sidepanel) context via
// chrome.tabs.captureVisibleTab — not inside the page. Kept in the
// content folder per project structure; imported by the sidepanel.

export async function captureScreenshot(expectedTabId: number, maxWidth = 1280): Promise<string | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id !== expectedTabId) return null;
    if (tab?.url && !/^https?:/.test(tab.url)) return null;
    const dataUrl = await chrome.tabs.captureVisibleTab({ format: 'jpeg', quality: 60 });
    if (!dataUrl) return null;
    // Downscale to bound payload size.
    const downscaled = await downscale(dataUrl, maxWidth);
    return downscaled ?? dataUrl;
  } catch {
    return null;
  }
}

function downscale(dataUrl: string, maxWidth: number): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timeout = window.setTimeout(() => finish(null), 2500);
    try {
      const img = new Image();
      img.onload = () => {
        try {
          if (img.width <= maxWidth) {
            window.clearTimeout(timeout);
            finish(dataUrl);
            return;
          }
          const scale = maxWidth / img.width;
          const canvas = document.createElement('canvas');
          canvas.width = maxWidth;
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            window.clearTimeout(timeout);
            finish(dataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          window.clearTimeout(timeout);
          finish(canvas.toDataURL('image/jpeg', 0.6));
        } catch {
          window.clearTimeout(timeout);
          finish(null);
        }
      };
      img.onerror = () => {
        window.clearTimeout(timeout);
        finish(null);
      };
      img.src = dataUrl;
    } catch {
      window.clearTimeout(timeout);
      finish(null);
    }
  });
}

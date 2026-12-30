const SAFE_LOCAL_FILE_IMAGE_RE = /^\/api\/files\/[a-zA-Z0-9-]+$/;
const SAFE_LOCAL_STATIC_IMAGE_RE = /^\/images\/[a-zA-Z0-9._/-]+$/;
const SAFE_RASTER_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/;

/**
 * Only allow locally hosted attachment/static images or base64 raster data URIs.
 * Blocks external http(s) images in Markdown to prevent prompt-injection data exfiltration.
 */
export function isSafeImageUrl(raw: string | undefined | null): boolean {
  const url = (raw || "").trim();
  if (!url) return false;
  if (SAFE_LOCAL_FILE_IMAGE_RE.test(url)) return true;
  if (SAFE_LOCAL_STATIC_IMAGE_RE.test(url) && !url.includes("..")) return true;
  if (SAFE_RASTER_DATA_IMAGE_RE.test(url)) return true;
  return false;
}

/**
 * Allow safe clickable link protocols (http, https, mailto, hash anchors, local /api/files/).
 * Blocks javascript:, data:, vbscript:, and protocol-relative URLs.
 */
export function isSafeLinkUrl(raw: string | undefined | null): boolean {
  const url = (raw || "").trim();
  if (!url) return false;
  if (url.startsWith("#")) return true;
  if (SAFE_LOCAL_FILE_IMAGE_RE.test(url)) return true;
  if (url.startsWith("//")) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

const PREVIEW_CSP_META =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data:;">';

/**
 * Build an HTML srcDoc for the sandboxed code preview iframe with an embedded CSP
 * that blocks outbound network requests (fetch, XHR, external images/scripts).
 */
export function buildSandboxedPreviewDoc(
  lang: string,
  codeText: string,
  svgBg: string,
  svgFg: string
): string {
  if (lang === "svg") {
    return `<!doctype html><html><head>${PREVIEW_CSP_META}</head><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:${svgBg};color:${svgFg};">${codeText}</body></html>`;
  }
  if (/<head[\s>]/i.test(codeText)) {
    return codeText.replace(/<head([^>]*)>/i, `<head$1>${PREVIEW_CSP_META}`);
  }
  if (/<html[\s>]/i.test(codeText)) {
    return codeText.replace(/<html([^>]*)>/i, `<html$1><head>${PREVIEW_CSP_META}</head>`);
  }
  return `<!doctype html><html><head>${PREVIEW_CSP_META}</head><body>${codeText}</body></html>`;
}

// HTML previews run in a sandboxed iframe with no scripts and no same-origin
// access. The CSP also blocks network requests, so opening a document cannot
// phone home or pull remote assets. Images and fonts may only use data: URLs.
export const HTML_PREVIEW_CSP =
  "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none';";

// Links are inert, matching the Markdown preview, because the app has no
// external-navigation handler. Fragment links still scroll within the preview.
const HEAD_INJECTION =
  `<meta charset="utf-8">` +
  `<meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_CSP}">` +
  `<style>a[href]{pointer-events:none;cursor:default}` +
  `a[href^="#"]{pointer-events:auto;cursor:pointer}</style>`;

// Remove the two elements that could navigate the preview without running a
// script: <base> changes link targets, and a refresh meta tag reloads the
// frame. The CSP blocks subresources but does not govern frame navigation.
function stripNavigation(source: string): string {
  return source
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '');
}

// Put the sandbox meta tags inside <head> when the document has one, so the
// browser applies them before the body is parsed. Fragments get a minimal
// document wrapper instead of being wrapped inside a second <body>.
export function sandboxHtml(source: string): string {
  const clean = stripNavigation(source);

  const head = /<head(\s[^>]*)?>/i;
  if (head.test(clean)) {
    return clean.replace(head, (match) => `${match}${HEAD_INJECTION}`);
  }

  const html = /<html(\s[^>]*)?>/i;
  if (html.test(clean)) {
    return clean.replace(
      html,
      (match) => `${match}<head>${HEAD_INJECTION}</head>`,
    );
  }

  const doctype = /^\s*<!doctype[^>]*>/i;
  if (doctype.test(clean)) {
    return clean.replace(
      doctype,
      (match) => `${match}<head>${HEAD_INJECTION}</head>`,
    );
  }

  return `<!doctype html><head>${HEAD_INJECTION}</head>${clean}`;
}

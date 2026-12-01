import { sandboxHtml } from './lib/html';

// The iframe has an empty sandbox attribute: no scripts, forms, popups, or
// same-origin access. The injected CSP blocks external network requests.
export function HtmlPreview({ source }: { source: string }) {
  return (
    <iframe
      className="html-preview"
      title="HTML preview"
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={sandboxHtml(source)}
    />
  );
}

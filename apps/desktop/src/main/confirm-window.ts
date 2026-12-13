/**
 * CAS's own confirmation window (E8), in place of the system message box. It belongs to main: it has
 * no preload, no script and no channel to the interface, so nothing in the renderer can answer it.
 * A button is a link to a reserved address that is never loaded: main reads it and cancels.
 */
import { BrowserWindow } from 'electron';

export interface ConfirmContent {
  readonly title: string;
  readonly message: string;
  /** Plain text; line breaks are kept and nothing in it is markup. */
  readonly detail: string;
  readonly allow: string;
  readonly cancel: string;
  readonly lang: string;
  /** A short guide the window can show in place of the question, and come back from. */
  readonly guide?: { readonly label: string; readonly title: string; readonly body: string; readonly back: string };
}

/** `.invalid` never resolves; the navigation is cancelled before anything is asked of the network. */
const ALLOW = 'https://confirm.invalid/allow';
const CANCEL = 'https://confirm.invalid/cancel';
const GUIDE = 'https://confirm.invalid/guide';
const BACK = 'https://confirm.invalid/back';

const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function page(content: ConfirmContent, heading: string, body: string, actions: string): string {
  const text = (value: string): string => escapeHtml(value);
  return `<!doctype html><html lang="${text(content.lang)}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${text(content.title)}</title><style>
:root{color-scheme:light dark;--bg:#fff;--ink:#242522;--ink2:#6c6e65;--line:#e4e2dc;--btn:#242522;--on:#faf9f6;--hover:#f1f0ec;--acc:#537b64}
@media (prefers-color-scheme:dark){:root{--bg:#262724;--ink:#eae8e2;--ink2:#a5a59d;--line:#343531;--btn:#eae8e2;--on:#20211f;--hover:#2d2e2b;--acc:#a0b49c}}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;padding:20px 22px 18px;background:var(--bg);color:var(--ink);font:13.5px/1.5 "Segoe UI",system-ui,sans-serif;border:1px solid var(--line);-webkit-app-region:drag}
h1{margin:0 0 10px;font-size:15px;font-weight:600}
.detail{flex:1;min-height:0;overflow:auto;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink2);font:inherit;-webkit-app-region:no-drag}
.actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px;-webkit-app-region:no-drag}
a{padding:6px 14px;border-radius:8px;border:1px solid var(--line);color:var(--ink);text-decoration:none;cursor:default}
a:hover{background:var(--hover)}
a.pri{background:var(--btn);border-color:var(--btn);color:var(--on)}
a:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
a.guide{align-self:flex-start;margin-top:10px;padding:0;border:0;text-decoration:underline;color:var(--acc);-webkit-app-region:no-drag}
a.guide:hover{background:none}
</style></head><body role="alertdialog" aria-labelledby="t" aria-describedby="d">
<h1 id="t">${text(heading)}</h1>
<pre class="detail" id="d">${text(body)}</pre>
${actions}
</body></html>`;
}

export function confirmHtml(content: ConfirmContent): string {
  const text = (value: string): string => escapeHtml(value);
  const link = content.guide === undefined ? '' : `<a class="guide" href="${GUIDE}" data-testid="confirm-guide">${text(content.guide.label)}</a>\n`;
  return page(
    content,
    content.message,
    content.detail,
    `${link}<div class="actions"><a href="${CANCEL}" data-testid="confirm-cancel" autofocus>${text(content.cancel)}</a><a class="pri" href="${ALLOW}" data-testid="confirm-allow">${text(content.allow)}</a></div>`,
  );
}

export function guideHtml(content: ConfirmContent): string {
  return page(
    content,
    content.guide?.title ?? '',
    content.guide?.body ?? '',
    `<div class="actions"><a class="pri" href="${BACK}" data-testid="confirm-back" autofocus>${escapeHtml(content.guide?.back ?? '')}</a></div>`,
  );
}

/** Resolves true only on an explicit "allow"; closing, Escape or any failure is a no. */
export function askToConfirm(parent: BrowserWindow, content: ConfirmContent): Promise<boolean> {
  return new Promise((resolve) => {
    const window = new BrowserWindow({
      parent,
      modal: true,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      width: content.guide === undefined ? 480 : 540,
      height: content.guide === undefined ? 320 : 400,
      useContentSize: true,
      title: content.title,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, devTools: false },
    });
    let answered = false;
    const answer = (allowed: boolean): void => {
      if (answered) return;
      answered = true;
      resolve(allowed);
      if (!window.isDestroyed()) window.destroy();
    };
    const show = (html: string): void => {
      void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => answer(false));
    };
    window.on('closed', () => answer(false));
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => {
      event.preventDefault();
      if (event.url === ALLOW || event.url === CANCEL) answer(event.url === ALLOW);
      else if (content.guide !== undefined && event.url === GUIDE) show(guideHtml(content));
      else if (event.url === BACK) show(confirmHtml(content));
    });
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault();
        answer(false);
      }
    });
    window.once('ready-to-show', () => window.show());
    show(confirmHtml(content));
  });
}

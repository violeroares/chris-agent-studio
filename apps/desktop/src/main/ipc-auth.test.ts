import { describe, expect, it } from 'vitest';
import { APP_RENDERER_ORIGIN, isAuthorizedRendererUrl, validateIpcSender, type IpcSenderEventLike } from './ipc-auth';

interface TestFrame {
  readonly url: string;
}

interface TestWindow {
  readonly webContents: { readonly mainFrame: TestFrame; isDestroyed(): boolean };
  destroy(): void;
}

function createWindow(mainFrameUrl: string): TestWindow {
  const mainFrame: TestFrame = { url: mainFrameUrl };
  let destroyed = false;
  return {
    webContents: { mainFrame, isDestroyed: () => destroyed },
    destroy: () => {
      destroyed = true;
    },
  };
}

function createEvent(sender: unknown, senderFrame: TestFrame | null | undefined): IpcSenderEventLike {
  // exactOptionalPropertyTypes: an absent frame stays absent, not undefined.
  return senderFrame === undefined ? { sender } : { sender, senderFrame };
}

describe('isAuthorizedRendererUrl (H01)', () => {
  it('accepts the private app://local origin in packaged and dev mode', () => {
    expect(isAuthorizedRendererUrl(`${APP_RENDERER_ORIGIN}/index.html`, true)).toBe(true);
    expect(isAuthorizedRendererUrl(`${APP_RENDERER_ORIGIN}/index.html`, false)).toBe(true);
    expect(isAuthorizedRendererUrl(`${APP_RENDERER_ORIGIN}/`, false)).toBe(true);
  });

  it('accepts Vite dev-server loopback origins only when not packaged', () => {
    expect(isAuthorizedRendererUrl('http://127.0.0.1:5173/', false)).toBe(true);
    expect(isAuthorizedRendererUrl('http://localhost:5173/', false)).toBe(true);
    expect(isAuthorizedRendererUrl('http://127.0.0.1:5173/', true)).toBe(false);
    expect(isAuthorizedRendererUrl('http://localhost:5173/', true)).toBe(false);
  });

  it('rejects foreign hosts, other app:// hosts, file URLs and malformed input', () => {
    expect(isAuthorizedRendererUrl('http://evil.com/', false)).toBe(false);
    expect(isAuthorizedRendererUrl('http://evil.com/', true)).toBe(false);
    expect(isAuthorizedRendererUrl('https://127.0.0.1.evil.com:5173/', false)).toBe(false);
    expect(isAuthorizedRendererUrl('app://evil/index.html', false)).toBe(false);
    expect(isAuthorizedRendererUrl('app://local.evil.com/', true)).toBe(false);
    expect(isAuthorizedRendererUrl('file:///C:/Windows/System32/cmd.exe', false)).toBe(false);
    expect(isAuthorizedRendererUrl('not a url', false)).toBe(false);
    expect(isAuthorizedRendererUrl('', true)).toBe(false);
  });
});

describe('validateIpcSender (H01)', () => {
  it('accepts the main window main frame serving an authorized URL', () => {
    const window = createWindow(`${APP_RENDERER_ORIGIN}/index.html`);
    const event = createEvent(window.webContents, window.webContents.mainFrame);
    expect(validateIpcSender(event, window, true)).toBe(true);
  });

  it('accepts a dev-server document only when not packaged', () => {
    const window = createWindow('http://127.0.0.1:5173/');
    const event = createEvent(window.webContents, window.webContents.mainFrame);
    expect(validateIpcSender(event, window, false)).toBe(true);
    expect(validateIpcSender(event, window, true)).toBe(false);
  });

  it('rejects a sender from another webContents', () => {
    const window = createWindow(`${APP_RENDERER_ORIGIN}/index.html`);
    const otherWindow = createWindow(`${APP_RENDERER_ORIGIN}/index.html`);
    const event = createEvent(otherWindow.webContents, otherWindow.webContents.mainFrame);
    expect(validateIpcSender(event, window, true)).toBe(false);
  });

  it('rejects subframes even when they serve an authorized URL', () => {
    const window = createWindow(`${APP_RENDERER_ORIGIN}/index.html`);
    const subFrame: TestFrame = { url: `${APP_RENDERER_ORIGIN}/index.html` };
    const event = createEvent(window.webContents, subFrame);
    expect(validateIpcSender(event, window, true)).toBe(false);
  });

  it('rejects events without a sender frame', () => {
    const window = createWindow(`${APP_RENDERER_ORIGIN}/index.html`);
    expect(validateIpcSender(createEvent(window.webContents, null), window, true)).toBe(false);
    expect(validateIpcSender(createEvent(window.webContents, undefined), window, true)).toBe(false);
  });

  it('rejects when the main document URL is not authorized', () => {
    const window = createWindow('http://evil.com/');
    const event = createEvent(window.webContents, window.webContents.mainFrame);
    expect(validateIpcSender(event, window, true)).toBe(false);
  });

  it('rejects a missing or destroyed window', () => {
    const window = createWindow(`${APP_RENDERER_ORIGIN}/index.html`);
    const event = createEvent(window.webContents, window.webContents.mainFrame);
    expect(validateIpcSender(event, null, true)).toBe(false);
    window.destroy();
    expect(validateIpcSender(event, window, true)).toBe(false);
  });
});
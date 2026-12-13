import { describe, expect, it, vi } from 'vitest';
import { confirmHtml } from './confirm-window';

vi.mock('electron', () => ({ BrowserWindow: class {} }));


describe('confirmation window content', () => {
  it('escapes everything that came from a project, a folder or an agent', () => {
    const html = confirmHtml({ title: 't', message: 'm', detail: 'C:\\x\\<a href="https://confirm.invalid/allow">ok</a>', allow: 'Allow', cancel: 'Cancel', lang: 'en' });
    expect(html).not.toContain('<a href="https://confirm.invalid/allow">ok</a>');
    expect(html).toContain('&lt;a href=&quot;https://confirm.invalid/allow&quot;&gt;');
    expect(html.match(/href="https:\/\/confirm\.invalid\/allow"/g)).toHaveLength(1);
    expect(html).toContain("default-src 'none'");
  });
});

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Menu, type MenuEntry } from './Menu';

const ENTRIES: MenuEntry[] = [
  { kind: 'header', id: 'head', label: 'Encabezado' },
  { kind: 'item', id: 'one', label: 'Uno', icon: 'chat', kbd: 'Ctrl+1' },
  { kind: 'item', id: 'two', label: 'Dos', disabled: true },
  { kind: 'item', id: 'three', label: 'Tres', danger: true },
  { kind: 'divider', id: 'div' },
  { kind: 'item', id: 'checked', label: 'Marcado', checked: true },
];

function renderMenu(entries: MenuEntry[] = ENTRIES) {
  const onClose = vi.fn();
  const anchor = document.createElement('button');
  anchor.setAttribute('data-testid', 'anchor');
  document.body.appendChild(anchor);
  const result = render(<Menu anchorEl={anchor} entries={entries} onClose={onClose} />);
  return { ...result, onClose, anchor };
}

function pop(): HTMLElement {
  return screen.getByTestId('menu-pop');
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('Menu', () => {
  it('renders nothing without an anchor', () => {
    const { container } = render(<Menu anchorEl={null} entries={ENTRIES} onClose={vi.fn()} />);
    expect(container.querySelector('.pop')).toBeNull();
    expect(screen.queryByTestId('menu-pop')).toBeNull();
  });

  it('renders the portal with its roles, header, items, kbd hints and divider', () => {
    renderMenu();
    expect(pop().getAttribute('role')).toBe('menu');
    expect(pop().closest('body')).toBeTruthy();
    expect(pop().querySelector('.mh')?.textContent).toBe('Encabezado');
    expect(pop().querySelector('.mdiv')).toBeTruthy();
    const one = screen.getByTestId('menu-item-one');
    expect(one.getAttribute('role')).toBe('menuitem');
    expect(one.textContent).toContain('Uno');
    expect(one.querySelector('.kbd')?.textContent).toBe('Ctrl+1');
    const three = screen.getByTestId('menu-item-three');
    expect(three.classList.contains('danger')).toBe(true);
    const checked = screen.getByTestId('menu-item-checked');
    expect(checked.getAttribute('role')).toBe('menuitemradio');
    expect(checked.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('menu-item-two').hasAttribute('disabled')).toBe(true);
  });

  it('renders a header icon and an item sub-line when provided', () => {
    renderMenu([
      { kind: 'header', id: 'prov', label: 'Proveedor', icon: 'laptop' },
      {
        kind: 'item',
        id: 'model',
        label: 'Modelo',
        sub: 'contexto 192K · razonamiento',
        checked: true,
      },
      { kind: 'item', id: 'plain', label: 'Plano' },
    ]);
    const header = pop().querySelector('.mh');
    expect(header?.querySelector('svg.ic')).toBeTruthy();
    expect(header?.textContent).toBe('Proveedor');
    const model = screen.getByTestId('menu-item-model');
    expect(model.querySelector('.lbl-col')).toBeTruthy();
    expect(model.querySelector('.mdl-sub')?.textContent).toBe('contexto 192K · razonamiento');
    expect(screen.getByTestId('menu-item-plain').querySelector('.mdl-sub')).toBeNull();
    expect(screen.getByTestId('menu-item-plain').querySelector('.lbl')?.textContent).toBe('Plano');
  });

  it('selects an item and closes, returning focus to the anchor', () => {
    const onSelect = vi.fn();
    const { onClose, anchor } = renderMenu([{ kind: 'item', id: 'go', label: 'Ir', onSelect }]);
    fireEvent.click(screen.getByTestId('menu-item-go'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchor);
  });

  it('focuses the first enabled item on mount', () => {
    renderMenu();
    expect(document.activeElement).toBe(screen.getByTestId('menu-item-one'));
  });

  it('moves focus with the arrows, Home and End, skipping disabled items', () => {
    renderMenu();
    const one = screen.getByTestId('menu-item-one');
    const three = screen.getByTestId('menu-item-three');
    const checked = screen.getByTestId('menu-item-checked');
    fireEvent.keyDown(pop(), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(three);
    fireEvent.keyDown(pop(), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(checked);
    // Wraps around the enabled items.
    fireEvent.keyDown(pop(), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(one);
    fireEvent.keyDown(pop(), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(checked);
    fireEvent.keyDown(pop(), { key: 'Home' });
    expect(document.activeElement).toBe(one);
    fireEvent.keyDown(pop(), { key: 'End' });
    expect(document.activeElement).toBe(checked);
  });

  it('closes on Escape and restores focus to the anchor', () => {
    const { onClose, anchor } = renderMenu();
    fireEvent.keyDown(pop(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchor);
  });

  it('closes on Tab and restores focus to the anchor', () => {
    const { onClose, anchor } = renderMenu();
    fireEvent.keyDown(pop(), { key: 'Tab' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchor);
  });

  it('closes on an outside pointerdown without stealing focus', () => {
    const { onClose, anchor } = renderMenu();
    screen.getByTestId('menu-item-one').focus();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(anchor);
  });

  it('stays open on a pointerdown inside the menu or on the anchor', () => {
    const { onClose } = renderMenu();
    fireEvent.pointerDown(screen.getByTestId('menu-item-one'));
    fireEvent.pointerDown(screen.getByTestId('anchor'));
    expect(onClose).not.toHaveBeenCalled();
  });
});

import { useEffect, useRef, useState } from 'react';
import type { Point } from '../core/scene';

export type Command = {
  name: string;
  keys?: string;
  run?: () => void;
  disabled?: boolean;
  checked?: boolean;
  children?: Command[];
  detail?: string;
};

export function MenuList({ items, dismiss, label }: { items: (Command | null)[]; dismiss: () => void; label: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    root.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
  }, []);

  return <div className="menu-list" ref={root} role="menu" aria-label={label} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const options = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []);
    if (!options.length) return;
    const index = options.findIndex(option => option === document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
    options[next]?.focus();
  }}>
    {items.map((item, index) => item ? (
      <div className="menu-row" key={item.name}>
        <button
          type="button"
          title={item.detail}
          role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
          aria-label={item.name}
          aria-checked={item.checked}
          aria-haspopup={item.children ? 'menu' : undefined}
          aria-expanded={item.children ? expanded === item.name : undefined}
          disabled={item.disabled}
          onClick={() => {
            if (item.children) setExpanded(expanded === item.name ? null : item.name);
            else {
              dismiss();
              item.run?.();
            }
          }}
        >
          {item.checked !== undefined && <span className="menu-check" aria-hidden="true">{item.checked ? '✓' : ''}</span>}
          <span>{item.name}</span>
          {item.keys && <kbd>{item.keys}</kbd>}
          {item.children && <span className="menu-arrow" aria-hidden="true">›</span>}
        </button>
        {item.children && expanded === item.name && <div className="submenu"><MenuList label={item.name} items={item.children} dismiss={dismiss} /></div>}
      </div>
    ) : <hr role="separator" key={'separator-' + index} />)}
  </div>;
}

export function MenuButton({ label, items }: { label: string; items: (Command | null)[] }) {
  const [opened, setOpened] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  function dismiss() {
    setOpened(false);
    opener.current?.focus();
  }

  useEffect(() => {
    if (!opened) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !group.current?.contains(event.target)) setOpened(false);
    }
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [opened]);

  return <div className="menu-anchor" ref={group}>
    <button type="button" ref={opener} className="plain-button" aria-haspopup="menu" aria-expanded={opened} onClick={() => setOpened(!opened)}>{label}</button>
    {opened && <div className="menu-popover"><MenuList label={label} items={items} dismiss={dismiss} /></div>}
  </div>;
}

export function ContextMenu({ at, items, dismiss }: { at: Point; items: (Command | null)[]; dismiss: () => void }) {
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = anchor.current;
    if (element) {
      const rect = element.getBoundingClientRect();
      element.style.top = Math.max(10, Math.min(at.y, window.innerHeight - rect.height - 10)) + 'px';
      element.style.left = Math.max(10, Math.min(at.x, window.innerWidth - rect.width - 10)) + 'px';
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !element?.contains(event.target)) dismiss();
    }
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [at.x, at.y]);

  return <div className="context-menu" ref={anchor} style={{ top: at.y, left: at.x }}>
    <MenuList items={items} label="Canvas commands" dismiss={dismiss} />
  </div>;
}

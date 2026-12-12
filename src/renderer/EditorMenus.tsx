import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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

type MenuListProps = {
  items: (Command | null)[];
  dismiss: () => void;
  label: string;
  returnToParent?: () => void;
};

function Submenu({ item, dismiss, returnToParent }: { item: Command; dismiss: () => void; returnToParent: () => void }) {
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!popup.current) return;
    const rect = popup.current.getBoundingClientRect();
    if (rect.right > window.innerWidth - 8) popup.current.dataset.opensLeft = 'true';
    const verticalCorrection = rect.bottom - (window.innerHeight - 8);
    if (verticalCorrection > 0) popup.current.style.top = `${-5 - verticalCorrection}px`;
  }, []);
  return <div ref={popup} className="submenu">
    <MenuList label={item.name} items={item.children ?? []} dismiss={dismiss} returnToParent={returnToParent} />
  </div>;
}

export function MenuList({ items, dismiss, label, returnToParent }: MenuListProps) {
  const root = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const hasCheckmarks = items.some((item) => item?.checked !== undefined);

  useEffect(() => {
    root.current?.querySelector<HTMLButtonElement>(':scope > .menu-row > button:not([disabled])')?.focus();
  }, []);

  return <div className="menu-list" ref={root} role="menu" aria-label={label} onKeyDown={event => {
    if (event.defaultPrevented) return;
    const options = Array.from(root.current?.querySelectorAll<HTMLButtonElement>(':scope > .menu-row > button:not([disabled])') ?? []);
    const active = options.find((button) => button === document.activeElement);
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      if (event.key === 'ArrowRight' && active?.getAttribute('aria-haspopup') === 'menu') {
        setExpanded(active.getAttribute('aria-label'));
      }
      if (event.key === 'ArrowLeft') returnToParent?.();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (!options.length) return;
    const index = active ? options.indexOf(active) : -1;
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
          {hasCheckmarks && <span className="menu-check" aria-hidden="true">{item.checked ? '✓' : ''}</span>}
          <span className="menu-label">{item.name}</span>
          {item.keys && <kbd>{item.keys}</kbd>}
          {item.children && <span className="menu-arrow" aria-hidden="true">›</span>}
        </button>
        {item.children && expanded === item.name && <Submenu item={item} dismiss={dismiss} returnToParent={() => {
          setExpanded(null);
          const buttons = root.current?.querySelectorAll<HTMLButtonElement>(':scope > .menu-row > button');
          Array.from(buttons ?? []).find(button => button.getAttribute('aria-label') === item.name)?.focus();
        }} />}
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
    <button type="button" ref={opener} className="plain-button" aria-haspopup="menu" aria-expanded={opened}
      onClick={() => setOpened(!opened)}
      onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpened(true); } }}>{label}</button>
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

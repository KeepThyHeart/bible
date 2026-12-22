import { useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { focusFirstMenuItem, handleMenuKey, useExclusiveMenu } from '../../lib/menuKeys';
import { itemDialogStore } from './itemDialogStore';
import type { ItemKind } from './types';

let nextId = 0;

/**
 * "+ Add" (plan) / "+ Display" (Control tab): the same split button both ways. The main part
 * uses the last-used kind; the caret opens a menu to choose Bible passage / Hymn / Quote.
 */
export function AddSplitButton(props: { destination: 'plan' | 'display'; onPick(kind: ItemKind): void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLButtonElement>(null);
  const id = useRef(`pz-split-${++nextId}`);
  useExclusiveMenu(id.current, open, () => setOpen(false));

  const label = props.destination === 'plan'
    ? String(t('present.item.addButton', { defaultValue: 'Add' }))
    : String(t('present.item.displayButton', { defaultValue: 'Display' }));
  const kinds: Array<{ kind: ItemKind; text: string }> = [
    { kind: 'passage', text: String(t('present.item.kindPassage', { defaultValue: 'Bible passage' })) },
    { kind: 'hymn', text: String(t('present.item.kindHymn', { defaultValue: 'Hymn' })) },
    { kind: 'quote', text: String(t('present.item.kindQuote', { defaultValue: 'Quote' })) },
  ];

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) caret.current?.focus();
  };
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) setTimeout(() => focusFirstMenuItem(wrap.current?.querySelector('[role="menu"]')), 0);
  };

  return (
    <div
      class="pz-split"
      ref={wrap}
      onFocusOut={(e) => {
        const to = (e as FocusEvent).relatedTarget as Node | null;
        if (open && to && !wrap.current?.contains(to)) setOpen(false);
      }}
    >
      <button type="button" class="pz-btn pz-split__main" onClick={() => props.onPick(itemDialogStore.lastKind)}>
        <i class="fa-solid fa-plus" aria-hidden="true" /> {label}
      </button>
      <button
        type="button"
        ref={caret}
        class="pz-btn pz-split__caret"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={String(t('present.item.chooseKind', { defaultValue: 'Choose what to add' }))}
        onClick={toggle}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); toggle(); }
        }}
      >
        <i class="fa-solid fa-caret-down" aria-hidden="true" />
      </button>
      {open && (
        <div
          class="pz-split__menu"
          role="menu"
          onKeyDown={(e) => { handleMenuKey(e as KeyboardEvent, e.currentTarget, () => close(true)); }}
        >
          {kinds.map((k) => (
            <button
              key={k.kind}
              type="button"
              role="menuitem"
              class="pz-split__item"
              onClick={() => { close(false); props.onPick(k.kind); }}
            >
              {k.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

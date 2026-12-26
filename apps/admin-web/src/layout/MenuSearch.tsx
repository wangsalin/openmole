import { CornerDownLeft, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  fallbackNavigationGroup,
  findNavGroup,
  NavItem,
} from '../shared/config/navigation';
import { useI18n } from '../shared/i18n/I18nContext';
import {
  navigationGroupMessageKey,
  navigationMessageKey,
} from '../shared/i18n/messages';

function commandShortcutLabel() {
  if (typeof navigator === 'undefined') return 'Ctrl K';
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
}

export function MenuSearch({ items, onSelect }: { items: NavItem[]; onSelect(path: string): void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const searchTerm = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!searchTerm) return items;
    return items.filter((item) => {
      const { label, menuKey, path, aliases, keywords } = item;
      const group =
        item.group ??
        findNavGroup(menuKey) ??
        fallbackNavigationGroup;
      const groupMessageKey = navigationGroupMessageKey(group);
      const messageKey = navigationMessageKey(
        item.localizationPath ?? path,
      );
      const localizedLabel = messageKey ? t(messageKey) : label;
      const localizedGroup = groupMessageKey ? t(groupMessageKey) : group;
      return [
        label,
        localizedLabel,
        menuKey,
        path,
        group,
        localizedGroup,
        ...(aliases ?? []),
        ...(keywords ?? []),
      ].some((value) => value.toLowerCase().includes(searchTerm));
    });
  }, [items, searchTerm, t]);

  const safeActiveIndex = results.length ? Math.min(activeIndex, results.length - 1) : -1;
  const activeResult = open && safeActiveIndex >= 0 ? results[safeActiveIndex] : undefined;
  const activeId = activeResult ? `${listId}-${safeActiveIndex}` : undefined;

  useEffect(() => {
    function handleGlobalKeyDown(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (open) close();
        else openPalette();
      }
    }
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (activeId) {
      document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeId]);

  function openPalette() {
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActiveIndex(0);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
    returnFocusRef.current?.focus();
    returnFocusRef.current = null;
  }

  function select(path: string) {
    returnFocusRef.current = null;
    close();
    onSelect(path);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!results.length) return;
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((prev) => {
        const next = prev + direction;
        if (next < 0) return results.length - 1;
        if (next >= results.length) return 0;
        return next;
      });
    } else if (event.key === 'Enter') {
      const result = activeResult ?? results[0];
      if (result) {
        event.preventDefault();
        select(result.path);
      }
    }
  }

  return (
    <>
      <button
        type="button"
        className="command-trigger"
        aria-label={t('search.openAria')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="Control+K Meta+K"
        onClick={openPalette}
      >
        <Search size={15} aria-hidden="true" />
        <span className="command-trigger-label">{t('search.trigger')}</span>
        <kbd className="command-kbd">{commandShortcutLabel()}</kbd>
      </button>

      {open ? (
        <div
          className="command-palette-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t('search.dialogAria')}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              close();
            }
          }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div className="command-palette-modal">
            <div className="command-palette-input-row">
              <Search size={18} aria-hidden="true" />
              <input
                ref={inputRef}
                type="search"
                role="combobox"
                aria-label={t('search.inputAria')}
                aria-autocomplete="list"
                aria-expanded={true}
                aria-controls={listId}
                aria-activedescendant={activeId}
                autoComplete="off"
                placeholder={t('search.placeholder')}
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setActiveIndex(0);
                }}
                onKeyDown={onKeyDown}
              />
              <button type="button" className="command-esc-btn" onClick={close}>
                Esc
              </button>
            </div>

            <ul id={listId} role="listbox" aria-label={t('search.pagesAria')} className="command-palette-list">
              {results.map((item, index) => {
                const {
                  path,
                  icon: Icon,
                  label,
                  menuKey,
                  localizationPath,
                } = item;
                const group =
                  item.group ??
                  findNavGroup(menuKey) ??
                  fallbackNavigationGroup;
                const groupMessageKey = group
                  ? navigationGroupMessageKey(group)
                  : undefined;
                const messageKey = navigationMessageKey(
                  localizationPath ?? path,
                );
                const itemLabel = messageKey ? t(messageKey) : label;
                const groupLabel = groupMessageKey
                  ? t(groupMessageKey)
                  : group;
                const selected = index === safeActiveIndex;
                return (
                  <li
                    key={path}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={selected}
                    className={`command-palette-item${selected ? ' selected' : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => select(path)}
                  >
                    <span className="command-item-main">
                      <Icon size={16} aria-hidden="true" />
                      <strong>{itemLabel}</strong>
                      {groupLabel ? <span className="command-item-group">{groupLabel}</span> : null}
                    </span>
                    <span className="command-item-right">
                      <code>{path}</code>
                      {selected ? <CornerDownLeft size={14} aria-hidden="true" /> : null}
                    </span>
                  </li>
                );
              })}
            </ul>

            {!results.length ? (
              <p className="command-palette-empty" role="status">
                {t('search.empty')}
              </p>
            ) : null}

            <div className="command-palette-footer">
              <span>{t('search.footerKeyboard')}</span>
              <span>{t('search.footerCount', { count: items.length })}</span>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

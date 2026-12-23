'use client';

import { useEffect, useRef, useState, type ElementType, type MouseEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PanelLeftClose, PanelLeftOpen, Search, ChevronRight } from 'lucide-react';

export interface GlassItem {
  label: string;
  href: string;
  badge?: number;
  group?: string;
  staging?: boolean;
}

export interface GlassSector {
  key: string;
  label: string;
  icon: ElementType;
  items: GlassItem[];
}

interface GlassNavigationProps {
  sectors: GlassSector[];
  /** Sector that contains the current page, if any. */
  currentSector?: string;
  isItemActive: (item: GlassItem) => boolean;
  /** Item the user just clicked, highlighted while its page loads. */
  isItemPending?: (item: GlassItem) => boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onExpand: () => void;
  onNavigate: (href: string, label?: string) => void;
  onAsk: () => void;
  brandHref: string;
  leading?: React.ReactNode;
  header?: React.ReactNode;
  footerLabel: string;
}

/**
 * Gold Glass navigation: a rail of sections plus a shelf showing the chosen
 * section's pages. Navigation only; each destination keeps its own permissions.
 */
export function GlassNavigation({
  sectors, currentSector, isItemActive, isItemPending, collapsed, onToggleCollapsed, onExpand,
  onNavigate, onAsk, brandHref, leading, header, footerLabel,
}: GlassNavigationProps) {
  const [open, setOpen] = useState<string>(currentSector ?? sectors[0]?.key ?? '');
  useEffect(() => { if (currentSector) setOpen(currentSector); }, [currentSector]);
  const shown = sectors.find(sector => sector.key === open) ?? sectors[0];
  const singleSector = sectors.length === 1;
  const router = useRouter();
  const prefetched = useRef(new Set<string>());

  // Warm the next page on hover or keyboard focus so it opens faster.
  const prefetch = (href: string) => {
    if (prefetched.current.has(href)) return;
    prefetched.current.add(href);
    try { router.prefetch?.(href); } catch { /* prefetch is best-effort */ }
  };

  const follow = (event: MouseEvent<HTMLAnchorElement>, item: GlassItem) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(item.href, item.label);
  };

  const selectSector = (sector: GlassSector) => {
    setOpen(sector.key);
    if (collapsed) onExpand();
    if (sector.items.length === 1 && !isItemActive(sector.items[0])) onNavigate(sector.items[0].href, sector.items[0].label);
  };

  return (
    <aside className={`gx-rail ${collapsed ? 'is-collapsed' : ''}`} aria-label="Portal navigation">
      <Link prefetch={false} href={brandHref} className="gx-brand" aria-label="Clubhouse by Infinite Hitting home">
        <span className="gx-brandmark" aria-hidden="true">C</span>
        {!collapsed && <span className="gx-brandtext"><strong>CLUBHOUSE</strong><small>BY INFINITE HITTING</small></span>}
      </Link>

      <button type="button" className="gx-nav-command" onClick={onAsk} aria-label="Ask or jump (Ctrl or Command K)" title={collapsed ? 'Ask or jump' : undefined}>
        <Search size={16} />
        {!collapsed && <><span>Ask or jump</span><kbd>⌘ K</kbd></>}
      </button>

      {!collapsed && leading}
      {!collapsed && header}

      <div className={`gx-nav-body ${singleSector ? 'is-single' : ''}`}>
        {!singleSector && (
          <nav className="gx-sectors" aria-label="Primary navigation">
            {sectors.map(sector => {
              const Icon = sector.icon;
              const selected = sector.key === open && !collapsed;
              const holdsCurrent = sector.key === currentSector;
              const alerts = sector.items.reduce((sum, item) => sum + (item.badge ?? 0), 0);
              return (
                <button
                  key={sector.key}
                  type="button"
                  className={`gx-sector ${selected ? 'is-open' : ''} ${holdsCurrent ? 'is-current' : ''}`}
                  aria-label={sector.label}
                  aria-expanded={sector.items.length > 1 ? selected : undefined}
                  aria-current={holdsCurrent ? 'location' : undefined}
                  title={`${sector.label} · ${sector.items.length} ${sector.items.length === 1 ? 'page' : 'pages'}`}
                  onClick={() => selectSector(sector)}
                  onMouseEnter={() => { if (sector.items.length === 1) prefetch(sector.items[0].href); }}
                >
                  <Icon size={18} strokeWidth={1.6} />
                  <span>{sector.label}</span>
                  {alerts > 0 && <em className="gx-badge" aria-label={`${alerts} need attention`}>{alerts > 99 ? '99+' : alerts}</em>}
                </button>
              );
            })}
          </nav>
        )}

        {/* Every sector's pages stay in the markup; only the chosen shelf is shown. */}
        {!collapsed && sectors.map((sector, sectorIndex) => (
          <div key={sector.key} className="gx-shelf" hidden={sector.key !== shown?.key}>
            <div className="gx-shelf-heading">
              <b>{sector.label}</b>
              {!singleSector && <small>{String(sectorIndex + 1).padStart(2, '0')} / {String(sectors.length).padStart(2, '0')}</small>}
            </div>
            <p className="gx-shelf-caption">{String(sector.items.length).padStart(2, '0')} {sector.items.length === 1 ? 'destination' : 'destinations'}</p>
            <nav aria-label={singleSector ? 'Primary navigation' : `${sector.label} pages`}>
              {sector.items.map((item, index) => {
                const active = isItemActive(item);
                const pending = active && !!isItemPending?.(item);
                const groupStart = item.group === 'Automations' && sector.items[index - 1]?.group !== 'Automations';
                return (
                  <div key={`${item.label}:${item.href}`}>
                    {groupStart && <div className="gx-shelf-group">Automations</div>}
                    <Link prefetch={false}
                      href={item.href}
                      onClick={event => follow(event, item)}
                      onMouseEnter={() => prefetch(item.href)}
                      onFocus={() => prefetch(item.href)}
                      aria-current={active ? 'page' : undefined}
                      aria-busy={pending || undefined}
                      className={`gx-destination portal-nav-link ${active ? 'is-active' : ''} ${pending ? 'is-pending' : ''} ${item.group === 'Automations' ? 'is-nested' : ''}`}
                    >
                      <i aria-hidden="true" />
                      <span>{item.label}</span>
                      {item.badge !== undefined && item.badge > 0 && <em className="gx-badge is-inline">{item.badge > 99 ? '99+' : item.badge}</em>}
                      {active && <ChevronRight size={11} aria-hidden="true" />}
                    </Link>
                  </div>
                );
              })}
            </nav>
          </div>
        ))}
      </div>

      <div className="gx-rail-bottom">
        {!collapsed && <div className="gx-rail-status"><i aria-hidden="true" />{footerLabel}</div>}
        <button type="button" className="gx-collapser" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} aria-expanded={!collapsed} onClick={onToggleCollapsed}>
          {collapsed ? <PanelLeftOpen size={16} /> : <><PanelLeftClose size={15} /><span>Compact navigation</span></>}
        </button>
      </div>
    </aside>
  );
}

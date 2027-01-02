import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { Link, useLocation } from "react-router-dom";
import type { HeaderNavItem } from "./HeaderNavigation";
import type { SettingsMenuItem } from "./pages/settings/settingsNavigation";
import { reservationsFilterHref } from "./utils/reservationNavigation";

const paths = {
  home: "M3 10 12 3l9 7v11H3V10Zm6 11v-7h6v7",
  calendar: "M3 5h18v16H3zM7 3v4m10-4v4M3 10h18",
  documents: "M6 3h8l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h5M8 12h8m-8 4h8",
  grid: "M3.5 3.5h7v7h-7zm10 0h7v7h-7zm-10 10h7v7h-7zm10 0h7v7h-7z",
  wallet: "M3 7h18v12H3zM3 10h18M7 15h3",
  user: "M20 21a8 8 0 0 0-16 0M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8-3 1-1.5-2-3.5-2 .2-1.5-1-1-2.2h-4L9.5 6l-1.5 1-2-.2-2 3.5L5 12l-1 1.5 2 3.5 2-.2 1.5 1 1 2.2h4l1-2.2 1.5-1 2 .2 2-3.5L20 12Z",
  close: "M5 5l14 14M19 5 5 19",
  next: "m10 6 6 6-6 6",
  logout: "M10 17l5-5-5-5m5 5H3m9-9h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7",
} as const;
type IconName = keyof typeof paths;
function Icon({ name }: { name: IconName }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}

const operationsSections = [
  { id: "organisation", label: "Organisation", links: ["/menages", "/taches", "/plannings"] },
  { id: "tarifs", label: "Rémunération et tarifs", links: ["/interventions", "/tarifs"] },
  { id: "historique", label: "Historique", links: ["/journaux"] },
] as const;

const groups = [
  { id: "today", label: "Aujourd’hui", icon: "home", to: "/aujourdhui" },
  { id: "stays", label: "Séjours", icon: "calendar", links: ["/calendrier", "/multicalendrier", "/reservations", "/demandes"] },
  { id: "documents", label: "Documents", icon: "documents", links: ["/devis", "/contrats", "/factures"] },
  { id: "operations", label: "Exploitation", icon: "grid", links: operationsSections.flatMap((section) => section.links) },
  { id: "finances", label: "Finances", icon: "wallet", links: ["/frais-professionnels", "/frais-personnels", "/statistiques", "/rapports"] },
  { id: "settings", label: "Paramètres", icon: "settings", links: ["/parametres"] },
  { id: "account", label: "Compte", icon: "user", links: ["/compte/apparence"] },
] as const;
type GroupId = (typeof groups)[number]["id"];

export function DockNavigation({ brand, headerActionsRef, items, settingsMenu, renderLabel, userName, userTitle, canWrite, canViewAmounts, canLogout, logout, sessionExpiresAt, reservationCount, requestsCount }: {
  brand: ReactNode;
  headerActionsRef: Ref<HTMLDivElement>;
  items: HeaderNavItem[];
  settingsMenu: SettingsMenuItem[];
  renderLabel: (item: HeaderNavItem) => ReactNode;
  userName?: string;
  userTitle?: string;
  canWrite: boolean;
  canViewAmounts: boolean;
  canLogout: boolean;
  logout: () => void;
  sessionExpiresAt?: string | null;
  reservationCount: number;
  requestsCount: number;
}) {
  const location = useLocation();
  const dockRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const controls = useRef<Partial<Record<GroupId, HTMLElement | null>>>({});
  const focusPanel = useRef(false);
  const [open, setOpen] = useState<GroupId | null>(null);
  const [expandedSettings, setExpandedSettings] = useState<string[]>([]);
  const [position, setPosition] = useState({ left: 80, top: 90, maxHeight: 500 });
  const visible = groups.map((group) => ({
    ...group,
    destinations: ("to" in group ? [group.to] : group.links)
      .map((path) => items.find((item) => item.to === path))
      .filter((item): item is HeaderNavItem => item !== undefined),
  })).filter((group) => group.id === "settings"
    ? settingsMenu.length > 0
    : group.destinations.length > 0 || group.id === "account");
  const selected = visible.find((group) => group.id === open && "links" in group);
  const inSettings = selected?.id === "settings";
  const reservationBadgeLabel = reservationCount === 1
    ? "1 nouvelle réservation sur les dernières 24 heures"
    : `${reservationCount} nouvelles réservations sur les dernières 24 heures`;

  const placePanel = useCallback(() => {
    const control = open ? controls.current[open] : null;
    if (!control || !panelRef.current) return;
    const rect = control.getBoundingClientRect();
    const mobile = window.matchMedia("(max-width: 600px)").matches;
    const width = Math.min(260, window.innerWidth - 24);
    const maxHeight = mobile ? Math.max(100, rect.top - 20) : window.innerHeight - 24;
    const height = Math.min(panelRef.current.scrollHeight + 2, maxHeight);
    const left = mobile ? rect.left + rect.width / 2 - width / 2 : rect.right + 12;
    const next = {
      left: Math.max(12, Math.min(left, window.innerWidth - width - 12)),
      top: mobile ? Math.max(12, rect.top - height - 12) : Math.max(12, Math.min(rect.top - 10, window.innerHeight - height - 12)),
      maxHeight,
    };
    setPosition((previous) => previous.left === next.left && previous.top === next.top && previous.maxHeight === next.maxHeight
      ? previous
      : next);
  }, [open]);

  const linkCount = inSettings ? settingsMenu.length : selected?.destinations.length;
  useLayoutEffect(() => {
    placePanel();
    const panel = panelRef.current;
    if (!focusPanel.current || !panel) return;
    focusPanel.current = false;
    const target = panel.querySelector<HTMLElement>(".nav-dock__link")
      ?? panel.querySelector<HTMLButtonElement>(".nav-dock__close");
    target?.focus();
  }, [placePanel, linkCount]);
  useEffect(() => { setOpen(null); }, [location.key]);

  const closePanel = useCallback((id: GroupId) => {
    setOpen(null);
    controls.current[id]?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const observer = open === "settings" && panel ? new ResizeObserver(placePanel) : null;
    if (panel) observer?.observe(panel);
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !dockRef.current?.contains(event.target)) setOpen(null); };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closePanel(open);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", placePanel);
    window.addEventListener("scroll", placePanel, true);
    return () => {
      observer?.disconnect();
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", placePanel);
      window.removeEventListener("scroll", placePanel, true);
    };
  }, [open, placePanel, closePanel]);

  const moveFocus = (event: KeyboardEvent<HTMLElement>, index: number) => {
    if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? visible.length - 1 : (index + (event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1) + visible.length) % visible.length;
    controls.current[visible[next].id]?.focus();
  };

  const renderDestination = (item: HeaderNavItem) => (
    <Link key={item.to} to={item.to}
      className={`nav-dock__link${item.isActive ? " nav-dock__link--active" : ""}`}
      aria-current={item.isActive ? "page" : undefined} onClick={() => setOpen(null)}>
      {renderLabel(item)}
    </Link>
  );

  const renderSettingsLinks = (links: SettingsMenuItem[], prefix: string, depth = 0): ReactNode =>
    links.map((item, index) => {
      const className = `nav-dock__link${item.isActive ? " nav-dock__link--active" : ""}`;
      if ("to" in item) {
        return <Link key={item.to} to={item.to} className={className}
          aria-current={item.isActive ? "page" : undefined} onClick={(event) => {
            if (event.detail === 0) closePanel("settings");
            else setOpen(null);
          }}>{item.label}</Link>;
      }

      const id = `${prefix}-${index}`;
      const expanded = expandedSettings[depth] === id;
      return <div key={item.label}>
        <button type="button" className={`${className} nav-dock__submenu`}
          aria-current={item.isActive ? "location" : undefined}
          aria-expanded={expanded} aria-controls={id}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            setExpandedSettings((previous) => previous[depth] === id
              ? previous.slice(0, depth)
              : [...previous.slice(0, depth), id]);
          }}>
          <span>{item.label}</span><Icon name="next" />
        </button>
        <div id={id} className="nav-dock__submenu-content" data-expanded={expanded}
          aria-hidden={!expanded || undefined}
          ref={(element) => { element?.toggleAttribute("inert", !expanded); }}>
          <div className="nav-dock__submenu-clip">
            <div className="nav-dock__links nav-dock__sublinks">
              {renderSettingsLinks(item.children, id, depth + 1)}
            </div>
          </div>
        </div>
      </div>;
    });

  return <>
    <header className="topbar topbar--redesign topbar--dock"><div className="header-identity">{brand}</div>
      <div className="dock-header-actions" ref={headerActionsRef} /></header>
    <nav ref={dockRef} className="nav-dock" aria-label="Navigation principale">
      <div className="nav-dock__rail">{visible.map((group, index) => {
        const active = group.destinations.some((item) => item.isActive)
          || (group.id === "settings" && settingsMenu.some((item) => item.isActive));
        const className = `nav-dock__button${active ? " nav-dock__button--active" : ""}`;
        const badge = group.id === "stays" ? reservationCount + requestsCount : 0;
        if ("to" in group) {
          return <Link key={group.id} to={group.to} ref={(node) => { controls.current[group.id] = node; }}
            className={className} aria-label={group.label} title={group.label} aria-current={active ? "page" : undefined}
            onKeyDown={(event) => moveFocus(event, index)} onClick={() => setOpen(null)}>
            <Icon name={group.icon} />
          </Link>;
        }
        return <Fragment key={group.id}>
          {group.id === "account" && index > 0 ? <span className="nav-dock__separator" aria-hidden="true" /> : null}
          <button ref={(node) => { controls.current[group.id] = node; }} type="button"
            className={className} aria-label={group.label} title={group.label} aria-expanded={open === group.id}
            aria-describedby={badge > 0 ? "nav-dock-stays-badge" : undefined}
            aria-current={group.id === "settings" && active ? "location" : undefined}
            aria-controls={open === group.id ? "nav-dock-flyout" : undefined} onKeyDown={(event) => moveFocus(event, index)}
            onClick={(event) => {
              focusPanel.current = event.detail === 0 && open !== group.id;
              if (group.id === "settings") setExpandedSettings([]);
              setOpen(open === group.id ? null : group.id);
            }}>
            <Icon name={group.icon} />
            {badge > 0 ? <span id="nav-dock-stays-badge" className="nav-dock__badge" aria-label={`${badge} notification${badge > 1 ? "s" : ""}`}>{badge}</span> : null}
          </button>
        </Fragment>;
      })}</div>
      {selected ? <div id="nav-dock-flyout" ref={panelRef} className="nav-dock__flyout" style={position} role="group" aria-labelledby="nav-dock-flyout-title">
        <div className="nav-dock__heading">
          <div className="nav-dock__heading-title">
            <strong id="nav-dock-flyout-title">{selected.label}</strong>
            {selected.id === "stays" && reservationCount > 0 && selected.destinations.some((item) => item.to === "/reservations") ? (
              <Link to={reservationsFilterHref("recent")} className="nav-badge nav-dock__recent-link"
                aria-label={`Voir les imports récents · ${reservationBadgeLabel}`}
                title={reservationBadgeLabel} onClick={() => setOpen(null)}>{reservationCount}</Link>
            ) : null}
          </div>
          <button type="button" className="nav-dock__close" aria-label="Fermer le menu" onClick={() => closePanel(selected.id)}><Icon name="close" /></button>
        </div>
        {selected.id === "account" && userName ? <div className="nav-dock__profile"><strong>{userName}</strong>{userTitle ? <span>{userTitle}</span> : null}</div> : null}
        <div className="nav-dock__links">
          {inSettings ? renderSettingsLinks(settingsMenu, "nav-dock-settings")
            : selected.id === "operations" ? operationsSections.map((section) => {
              const destinations = selected.destinations.filter((item) => section.links.some((path) => path === item.to));
              if (!destinations.length) return null;
              const headingId = `nav-dock-operations-${section.id}`;
              return <div key={section.id} className="nav-dock__section" role="group" aria-labelledby={headingId}>
                <p id={headingId} className="nav-dock__section-title">{section.label}</p>
                <div className="nav-dock__links">{destinations.map(renderDestination)}</div>
              </div>;
            }) : selected.destinations.map(renderDestination)}
        </div>
        {selected.id === "account" && (!canWrite || !canViewAmounts || canLogout) ? <div className="nav-dock__footer">
          {!canWrite ? <span className="nav-dock__access">Lecture seule</span> : null}
          {!canViewAmounts ? <span className="nav-dock__access">Montants masqués</span> : null}
          {canLogout ? <button type="button" className="nav-dock__link"
            title={sessionExpiresAt ? `Session active jusqu'au ${new Date(sessionExpiresAt).toLocaleString("fr-FR")}` : "Déconnecter la session"}
            onClick={() => { setOpen(null); logout(); }}>
            <Icon name="logout" /><span>Déconnexion</span>
          </button> : null}
        </div> : null}
      </div> : null}
    </nav>
  </>;
}

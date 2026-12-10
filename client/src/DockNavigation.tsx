import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { NavLink, useLocation } from "react-router-dom";
import type { HeaderNavItem } from "./HeaderNavigation";

const paths = {
  home: "M3 10 12 3l9 7v11H3V10Zm6 11v-7h6v7",
  calendar: "M3 5h18v16H3zM7 3v4m10-4v4M3 10h18",
  documents: "M6 3h8l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h5M8 12h8m-8 4h8",
  grid: "M3.5 3.5h7v7h-7zm10 0h7v7h-7zm-10 10h7v7h-7zm10 0h7v7h-7z",
  wallet: "M3 7h18v12H3zM3 10h18M7 15h3",
  user: "M20 21a8 8 0 0 0-16 0M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  chevron: "m6 9 6 6 6-6",
  close: "M5 5l14 14M19 5 5 19",
  logout: "M10 17l5-5-5-5m5 5H3m9-9h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7",
} as const;
type IconName = keyof typeof paths;
function Icon({ name }: { name: IconName }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}

const groups = [
  { id: "home", label: "Accueil", icon: "home", sections: [{ title: "Aujourd’hui", links: ["/aujourdhui"] }] },
  { id: "planning", label: "Planning", icon: "calendar", sections: [
    { title: "Séjours", links: ["/calendrier", "/reservations", "/demandes"] },
    { title: "Tarifs", links: ["/tarifs"] },
  ] },
  { id: "documents", label: "Documents", icon: "documents", sections: [
    { title: "Contrats et devis", links: ["/contrats", "/devis"] },
    { title: "Facturation", links: ["/factures"] },
    { title: "Déclarations", links: ["/rapports"] },
  ] },
  { id: "management", label: "Gestion", icon: "grid", sections: [
    { title: "Hébergements", links: ["/gites"] },
    { title: "Opérations", links: ["/taches", "/interventions"] },
  ] },
  { id: "finances", label: "Finances", icon: "wallet", sections: [
    { title: "Dépenses", links: ["/frais-professionnels", "/frais-personnels"] },
    { title: "Analyses", links: ["/statistiques"] },
  ] },
  { id: "account", label: "Compte", icon: "user", sections: [
    { title: "Compte et réglages", links: ["/abonnement", "/parametres"] },
  ] },
] as const;
type GroupId = (typeof groups)[number]["id"];

export function DockNavigation({ brand, headerActionsRef, items, renderLabel, userName, userTitle, canWrite, canViewAmounts, canLogout, logout, sessionExpiresAt, reservationCount, requestsCount }: {
  brand: ReactNode;
  headerActionsRef: Ref<HTMLDivElement>;
  items: HeaderNavItem[];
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
  const buttons = useRef<Partial<Record<GroupId, HTMLButtonElement | null>>>({});
  const [open, setOpen] = useState<GroupId | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [position, setPosition] = useState({ left: 80, top: 90, maxHeight: 500 });
  const visible = groups.map((group) => ({ ...group, sections: group.sections.map((section) => ({
    ...section, links: section.links.map((path) => items.find((item) => item.to === path)).filter((item): item is HeaderNavItem => Boolean(item)),
  })).filter((section) => section.links.length > 0) })).filter((group) => group.sections.length > 0 || (group.id === "account" && (canLogout || !canWrite || !canViewAmounts)));
  const selected = visible.find((group) => group.id === open);

  const placePanel = useCallback(() => {
    if (!open || !panelRef.current || !buttons.current[open]) return;
    const rect = buttons.current[open]!.getBoundingClientRect();
    const mobile = window.matchMedia("(max-width: 600px)").matches;
    const width = Math.min(260, window.innerWidth - 24);
    const maxHeight = mobile ? Math.max(100, rect.top - 20) : window.innerHeight - 24;
    const height = Math.min(panelRef.current.scrollHeight, maxHeight);
    const left = mobile ? rect.left + rect.width / 2 - width / 2 : rect.right + 12;
    setPosition({
      left: Math.max(12, Math.min(left, window.innerWidth - width - 12)),
      top: mobile ? Math.max(12, rect.top - height - 12) : Math.max(12, Math.min(rect.top - 10, window.innerHeight - height - 12)),
      maxHeight,
    });
  }, [open]);

  useLayoutEffect(() => { placePanel(); }, [placePanel, expanded]);
  useEffect(() => { setOpen(null); }, [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !dockRef.current?.contains(event.target)) setOpen(null); };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(null);
      buttons.current[open]?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", placePanel);
    window.addEventListener("scroll", placePanel, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", placePanel);
      window.removeEventListener("scroll", placePanel, true);
    };
  }, [open, placePanel]);

  const toggle = (id: GroupId) => {
    if (open === id) { setOpen(null); return; }
    const group = visible.find((entry) => entry.id === id);
    setExpanded(group?.sections.find((section) => section.links.some((item) => item.isActive))?.title ?? group?.sections[0]?.title ?? null);
    setOpen(id);
  };
  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? visible.length - 1 : (index + (event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1) + visible.length) % visible.length;
    buttons.current[visible[next].id]?.focus();
  };

  return <>
    <header className="topbar topbar--redesign topbar--dock">
      <div className="header-identity">{brand}</div>
      <div className="dock-header-actions" ref={headerActionsRef} />
    </header>
    <nav ref={dockRef} className="nav-dock" aria-label="Navigation principale">
      <div className="nav-dock__rail">{visible.map((group, index) => {
        const active = group.sections.some((section) => section.links.some((item) => item.isActive));
        const badge = group.id === "planning" ? reservationCount + requestsCount : 0;
        return <button key={group.id} ref={(node) => { buttons.current[group.id] = node; }} type="button" className={`nav-dock__button${active ? " nav-dock__button--active" : ""}`} aria-label={group.label} title={group.label} aria-expanded={open === group.id} aria-controls={open === group.id ? "nav-dock-flyout" : undefined} onKeyDown={(event) => moveFocus(event, index)} onClick={(event) => { toggle(group.id); if (event.detail === 0 && open !== group.id) requestAnimationFrame(() => panelRef.current?.querySelector<HTMLButtonElement>(".nav-dock__section-trigger")?.focus()); }}><Icon name={group.icon} />{badge > 0 ? <span className="nav-dock__badge" aria-label={`${badge} notification${badge > 1 ? "s" : ""}`}>{badge}</span> : null}</button>;
      })}</div>
      {selected ? <div id="nav-dock-flyout" ref={panelRef} className="nav-dock__flyout" style={position} aria-label={`Menu ${selected.label}`}>
        <div className="nav-dock__heading"><strong>{selected.label}</strong><button type="button" className="nav-dock__close" aria-label="Fermer le menu" onClick={() => { setOpen(null); buttons.current[selected.id]?.focus(); }}><Icon name="close" /></button></div>
        {selected.id === "account" && userName ? <div className="nav-dock__profile"><strong>{userName}</strong>{userTitle ? <span>{userTitle}</span> : null}</div> : null}
        {selected.sections.map((section, index) => {
          const sectionId = `nav-dock-section-${selected.id}-${index}`;
          const isExpanded = expanded === section.title;
          return <section className="nav-dock__section" key={section.title}><button type="button" className="nav-dock__section-trigger" aria-expanded={isExpanded} aria-controls={sectionId} onClick={() => setExpanded(isExpanded ? null : section.title)}><span>{section.title}</span><Icon name="chevron" /></button><div id={sectionId} className="nav-dock__section-links" hidden={!isExpanded}>{section.links.map((item) => <NavLink key={item.to} to={item.to} className={`nav-dock__link${item.isActive ? " nav-dock__link--active" : ""}`} aria-current={item.isActive ? "page" : undefined} onClick={() => setOpen(null)}>{renderLabel(item)}</NavLink>)}</div></section>;
        })}
        {selected.id === "account" && (!canWrite || !canViewAmounts || canLogout) ? <div className="nav-dock__footer">{!canWrite ? <span className="nav-dock__access">Lecture seule</span> : null}{!canViewAmounts ? <span className="nav-dock__access">Montants masqués</span> : null}{canLogout ? <button type="button" className="nav-dock__link" title={sessionExpiresAt ? `Session active jusqu'au ${new Date(sessionExpiresAt).toLocaleString("fr-FR")}` : "Déconnecter la session"} onClick={() => { setOpen(null); logout(); }}><Icon name="logout" /><span>Déconnexion</span></button> : null}</div> : null}
      </div> : null}
    </nav>
  </>;
}

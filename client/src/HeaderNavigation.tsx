import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";

export type HeaderNavItem = {
  to: string;
  label: string;
  isActive: boolean;
};

const iconPaths = {
  grid: "M3.5 3.5h7v7h-7zm10 0h7v7h-7zm-10 10h7v7h-7zm10 0h7v7h-7z",
  documents: "M6 3h8l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h5M8 12h8m-8 4h8",
  chevron: "m6 9 6 6 6-6",
  user: "M20 21a8 8 0 0 0-16 0M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  today: "M12 3 14.7 9h6.5l-4.9 4.5 1.5 6.8-5.8-3.6-5.8 3.6 1.5-6.8L2.8 9h6.5L12 3Z",
  tasks: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  cleaning: "M4 20h16M6 17V7l6-3 6 3v10M9 10h6m-6 3h6",
  planning: "M3 5h18v16H3zM7 3v4m10-4v4M3 10h18",
  contracts: "M7 3h7l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm7 0v5h5M9 12h6m-6 4h6",
  quotes: "M7 3h10a2 2 0 0 1 2 2v16l-3-2-4 2-4-2-3 2V5a2 2 0 0 1 2-2Zm2 5h6m-6 4h6",
  invoices: "M7 3h10a2 2 0 0 1 2 2v16l-3-2-4 2-4-2-3 2V5a2 2 0 0 1 2-2Zm2 5h6m-6 4h6m-6 4h4",
  expenses: "M3 7h18v12H3zM3 10h18M7 15h3",
  statistics: "M4 20v-6m5 6V9m5 11v-4m5 4V4",
  reports: "M4 20h16M6 17V6h12v11M9 13l2-2 2 2 3-4",
  gites: "M3 10 12 3l9 7v11H3V10Zm6 11v-7h6v7",
  rates: "M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-4 0v6",
  subscription: "M4 7h16v13H4zM7 4h10M4 11h16m-12 5h4",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8-3 1-1.5-2-3.5-2 .2-1.5-1-1-2.2h-4L9.5 6l-1.5 1-2-.2-2 3.5L5 12l-1 1.5 2 3.5 2-.2 1.5 1 1 2.2h4l1-2.2 1.5-1 2 .2 2-3.5L20 12Z",
  logout: "M10 17l5-5-5-5m5 5H3m9-9h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7",
} as const;

type HeaderIconName = keyof typeof iconPaths;

function HeaderIcon({ name }: { name: HeaderIconName }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={iconPaths[name]} /></svg>;
}

const primaryPaths = ["/aujourdhui", "/calendrier", "/reservations", "/demandes"];
const groups = {
  documents: [
    { title: "Séjours", links: [{ to: "/contrats", icon: "contracts" }, { to: "/devis", icon: "quotes" }] },
    { title: "Facturation", links: [{ to: "/factures", icon: "invoices" }] },
    { title: "Déclarations", links: [{ to: "/rapports", icon: "reports" }] },
  ],
  gestion: [
    { title: "Tarifs", links: [{ to: "/tarifs", icon: "rates" }] },
    { title: "Dépenses", links: [{ to: "/frais-professionnels", icon: "expenses" }, { to: "/frais-personnels", icon: "expenses" }] },
    { title: "Exploitation", links: [
      { to: "/menages", icon: "cleaning" },
      { to: "/taches", icon: "tasks" },
      { to: "/plannings", icon: "planning" },
      { to: "/interventions", icon: "expenses" },
    ] },
  ],
  proprietaire: [
    { title: "Analyses", links: [{ to: "/statistiques", icon: "statistics" }] },
    { title: "Compte", links: [{ to: "/abonnement", icon: "subscription" }, { to: "/parametres", icon: "settings" }] },
  ],
} as const;

type MenuName = keyof typeof groups;

export function HeaderNavigation({ brand, items, renderLabel, userName, userTitle, canWrite, canViewAmounts, canLogout, logout, sessionExpiresAt }: {
  brand: ReactNode;
  items: HeaderNavItem[];
  renderLabel: (item: HeaderNavItem) => ReactNode;
  userName?: string;
  userTitle?: string;
  canWrite: boolean;
  canViewAmounts: boolean;
  canLogout: boolean;
  logout: () => void;
  sessionExpiresAt?: string | null;
}) {
  const location = useLocation();
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRefs = useRef<Record<MenuName, HTMLButtonElement | null>>({ documents: null, gestion: null, proprietaire: null });
  const [openMenu, setOpenMenu] = useState<MenuName | null>(null);
  const primaryItems = primaryPaths.map((path) => items.find((item) => item.to === path)).filter((item): item is HeaderNavItem => Boolean(item));

  useEffect(() => setOpenMenu(null), [location.pathname]);

  useEffect(() => {
    if (!openMenu) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !headerRef.current?.contains(event.target)) setOpenMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
        menuButtonRefs.current[openMenu]?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [openMenu]);

  const renderMenu = (name: MenuName, title: string, icon: HeaderIconName) => {
    const sections = groups[name].map((section) => ({
      title: section.title,
      links: section.links.map((link) => ({ ...link, item: items.find((item) => item.to === link.to) })).filter((link) => link.item !== undefined),
    })).filter((section) => section.links.length > 0);
    if (sections.length === 0 && name !== "proprietaire") return null;
    const expanded = openMenu === name;
    const active = sections.some((section) => section.links.some(({ item }) => item?.isActive));
    return <div className="header-menu" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpenMenu(null);
    }} key={name}>
      <button ref={(node) => { menuButtonRefs.current[name] = node; }} type="button" className={`header-menu__trigger${name === "proprietaire" ? " header-menu__trigger--account" : ""}`} aria-label={title} aria-expanded={expanded} aria-controls={`header-menu-${name}`} data-current={active || undefined} onClick={() => setOpenMenu(expanded ? null : name)}>
        <HeaderIcon name={icon} /><span>{title}</span><HeaderIcon name="chevron" />
      </button>
      <div id={`header-menu-${name}`} className="header-menu__panel" hidden={!expanded}>
        {name === "proprietaire" && userName ? <div className="header-menu__profile"><strong>{userName}</strong>{userTitle ? <span>{userTitle}</span> : null}</div> : null}
        <nav aria-label={`Menu ${title}`}>
          {sections.map((section) => <section className="header-menu__section" key={section.title} aria-label={section.title}>
            <h2>{section.title}</h2>
            {section.links.map(({ icon: linkIcon, item }) => item && <NavLink key={item.to} to={item.to} className={`header-menu__item${item.isActive ? " header-menu__item--active" : ""}`} aria-current={item.isActive ? "page" : undefined} onClick={() => setOpenMenu(null)}>
              <HeaderIcon name={linkIcon} /><span>{item.label}</span>
            </NavLink>)}
          </section>)}
        </nav>
        {name === "proprietaire" && (!canWrite || !canViewAmounts || canLogout) ? <div className="header-menu__footer">
          {!canWrite ? <span className="header-menu__access">Lecture seule</span> : null}
          {!canViewAmounts ? <span className="header-menu__access">Montants masqués</span> : null}
          {canLogout ? <button type="button" className="header-menu__item" title={sessionExpiresAt ? `Session active jusqu'au ${new Date(sessionExpiresAt).toLocaleString("fr-FR")}` : "Déconnecter la session"} onClick={() => { setOpenMenu(null); logout(); }}><HeaderIcon name="logout" /><span>Déconnexion</span></button> : null}
        </div> : null}
      </div>
    </div>;
  };

  return <header className="topbar topbar--redesign" ref={headerRef}>
    <div className="header-identity">{brand}</div>
    <nav className="header-primary" aria-label="Navigation principale">
      {primaryItems.map((item) => <NavLink key={item.to} to={item.to} className={`header-primary__link${item.to === "/aujourdhui" ? " header-primary__link--today" : ""}${item.isActive ? " header-primary__link--active" : ""}`} aria-current={item.isActive ? "page" : undefined} aria-label={item.to === "/aujourdhui" ? item.label : undefined} title={item.to === "/aujourdhui" ? item.label : undefined} onClick={() => setOpenMenu(null)}>{item.to === "/aujourdhui" ? <HeaderIcon name="today" /> : renderLabel(item)}</NavLink>)}
    </nav>
    <div className="header-actions">{renderMenu("documents", "Documents", "documents")}{renderMenu("gestion", "Gestion", "grid")}{renderMenu("proprietaire", "Propriétaire", "user")}</div>
  </header>;
}

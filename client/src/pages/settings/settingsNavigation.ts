const lodgingSettingsSegment = "hebergements";
export const lodgingSettingsPath = `/parametres/${lodgingSettingsSegment}`;

const settingsCategories = [
  {
    label: "Organisation",
    pages: [
      { label: "Identité", path: "organisation" },
      { label: "Entreprises", path: "entreprises" },
    ],
  },
  {
    label: "Abonnement",
    pages: [{ label: "Abonnement", path: "abonnement" }],
  },
  {
    label: "Personnalisation",
    pages: [{ label: "Widgets", path: "widgets" }],
  },
  {
    label: "Hébergements",
    pages: [
      { label: "Hébergements", path: lodgingSettingsSegment },
      { label: "Canaux de réservation", path: "canaux-reservation" },
      { label: "Règlements", path: "reglements" },
      { label: "Taxe de séjour", path: "taxe-sejour" },
      { label: "Couleurs des paiements", path: "couleurs-sources" },
    ],
  },
  {
    label: "Canaux de communication",
    pages: [
      { label: "E-mails", path: "emails" },
      { label: "SMS", path: "sms" },
      { label: "Notifications", path: "notifications" },
    ],
  },
  {
    label: "Tâches et rappels",
    pages: [{ label: "Tâches", path: "taches" }],
  },
  {
    label: "Connexions",
    pages: [
      { label: "Modules", path: "connexions" },
      { label: "Sources iCal", path: "ical-sources" },
      { label: "Exports iCal", path: "ical-exports" },
      { label: "Synchronisation", path: "ical-sync" },
      { label: "Pump / Airbnb", path: "pump" },
      { label: "Smart Life", path: "smartlife" },
    ],
  },
  {
    label: "Équipe et accès",
    pages: [
      { label: "Utilisateurs", path: "utilisateurs" },
      { label: "Sécurité", path: "securite" },
    ],
  },
  {
    label: "Données et sauvegardes",
    pages: [
      { label: "Journal des imports", path: "journal-imports" },
    ],
  },
  {
    label: "Système et diagnostics",
    pages: [{ label: "Système et diagnostics", path: "systeme" }],
  },
] as const;

export type SettingsMenuItem = {
  label: string;
  isActive: boolean;
} & ({ to: string } | { children: SettingsMenuItem[] });

const notificationPath = "/parametres/notifications";
export const notificationChannelsPath = `${notificationPath}?onglet=canaux`;

export function isNotificationChannels(search: URLSearchParams | string) {
  return new URLSearchParams(search).get("onglet") === "canaux";
}

export function getSettingsMenu({
  pathname,
  search,
  canAccessSettings,
  canAccessWidgets,
  canAccessLodging,
  isOwner,
}: {
  pathname: string;
  search: string;
  canAccessSettings: boolean;
  canAccessWidgets: boolean;
  canAccessLodging: boolean;
  isOwner: boolean;
}): SettingsMenuItem[] {
  const segment = pathname.startsWith("/parametres/") ? pathname.split("/")[2] : "";
  const activePage = segment === "email-quotidien" ? "notifications" : segment;

  return settingsCategories.flatMap<SettingsMenuItem>(({ label, pages }) => {
    const children = pages.flatMap<SettingsMenuItem>(({ label, path }) => {
      const canAccessPage = path === lodgingSettingsSegment ? canAccessLodging
        : path === "widgets" ? canAccessWidgets
        : canAccessSettings;
      if (!canAccessPage) return [];
      if ((path === "utilisateurs" || path === "notifications") && !isOwner) return [];

      const isActive = activePage === path;
      if (path === "notifications") {
        const channels = isNotificationChannels(search);
        return [{
          label, isActive, children: [
            { label: "Règles d’envoi", to: notificationPath, isActive: isActive && !channels },
            { label: "Appareils et canaux", to: notificationChannelsPath, isActive: isActive && channels },
          ],
        }];
      }

      return [{ label, to: `/parametres/${path}`, isActive }];
    });

    if (children.length === 0) return [];
    if (children.length === 1 && "to" in children[0] && children[0].to !== lodgingSettingsPath) {
      return [{ ...children[0], label }];
    }
    return [{ label, isActive: children.some((item) => item.isActive), children }];
  });
}

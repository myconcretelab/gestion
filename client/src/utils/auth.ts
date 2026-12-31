export const AUTH_REQUIRED_EVENT = "contrats:auth-required";

export const APP_PAGES = [
  { id: "today", label: "Aujourd’hui" },
  { id: "reservations", label: "Réservations" },
  { id: "booking_requests", label: "Demandes" },
  { id: "calendar", label: "Calendrier" },
  { id: "planning_relay", label: "Ménages, tâches et plannings" },
  { id: "contracts", label: "Contrats" },
  { id: "invoices", label: "Factures" },
  { id: "gites", label: "Hébergements" },
  { id: "professional_expenses", label: "Frais professionnels" },
  { id: "personal_expenses", label: "Frais personnels" },
  { id: "statistics", label: "Statistiques" },
  { id: "rates", label: "Tarifs" },
  { id: "settings", label: "Paramètres" },
] as const;
export type AppPageId = (typeof APP_PAGES)[number]["id"];
export type AppUserStatus = "owner" | "worker" | "custom";
export type AppUserRole = "owner" | "worker";

export type AppUser = {
  id: string;
  loginId: string | null;
  displayName: string;
  firstName: string;
  lastName: string;
  gestionnaireId: string | null;
  intervenantId: string | null;
  roles: AppUserRole[];
  status: AppUserStatus;
  telephone: string | null;
  email: string | null;
  adresse: string | null;
  telegramChatId: string | null;
  hourlyRate: number;
  cleaningCheckRate: number;
  fullCleaningRate: number;
  fullCleaningRates: Record<string, number>;
  directCleaningValidation: boolean;
  pageAccess: AppPageId[];
  isActive: boolean;
  permissions: {
    canWrite: boolean;
    canViewAmounts: boolean;
    isOwner: boolean;
  };
};

let currentUser: AppUser | null = null;

export const setCurrentAuthUser = (user: AppUser | null) => {
  currentUser = user;
};

export const getCurrentAuthUserId = () => currentUser?.id ?? "anonymous";

export const canCurrentUserViewAmounts = () =>
  currentUser?.permissions.canViewAmounts ?? true;
export const canCurrentUserManageIntegrations = () => currentUser?.permissions.isOwner ?? false;

export const canCurrentUserAccessPage = (page: AppPageId) =>
  !currentUser || currentUser.permissions.isOwner || currentUser.pageAccess.includes(page);

export const canCurrentUserWritePage = (page: AppPageId) =>
  canCurrentUserAccessPage(page) && (!currentUser || currentUser.permissions.canWrite);

export type ServerAuthSession = {
  required: boolean;
  authenticated: boolean;
  passwordConfigured: boolean;
  sessionDurationHours: number;
  sessionExpiresAt: string | null;
  user: AppUser | null;
};

export type ServerSecuritySettings = {
  enabled: boolean;
  passwordConfigured: boolean;
  sessionDurationHours: number;
  sessionExpiresAt: string | null;
};

export type ServerSecuritySaveResult = {
  settings: ServerSecuritySettings;
  session: ServerAuthSession;
};

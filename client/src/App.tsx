import { Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from "react";
import { Route, Routes, Navigate, useLocation, useNavigate } from "react-router-dom";
import { DockNavigation } from "./DockNavigation";
import ReservationsView from "./features/reservations";
import SettingsShell from "./pages/settings/SettingsShell";
import { getSettingsMenu, lodgingSettingsPath, notificationChannelsPath } from "./pages/settings/settingsNavigation";
import { apiFetch, ApiError, isAbortError } from "./utils/api";
import { AUTH_REQUIRED_EVENT, setCurrentAuthUser, type AppPageId, type AppUser, type ServerAuthSession } from "./utils/auth";
import { APP_NOTICE_EVENT, type AppNotice } from "./utils/appNotices";
import { BOOKING_REQUESTS_CHANGED_EVENT } from "./utils/bookingRequestsBadge";
import { RECENT_IMPORTS_CHANGED_EVENT } from "./utils/recentImportsBadge";
import type { ModuleKey, PublicInstallationConfig } from "./utils/installation";
import { clearPushOnAccountChange, disableDeviceNotifications } from "./utils/pushNotifications";
import { getReservationDialogRoute } from "./utils/reservationNavigation";
import { notifyReservationsChanged } from "./utils/reservationUpdates";

const GitesPage = lazy(() => import("./features/properties"));
const ContratsListPage = lazy(() => import("./pages/ContratsListPage"));
const ContratFormPage = lazy(() => import("./pages/ContratFormPage"));
const ContratDetailPage = lazy(() => import("./pages/ContratDetailPage"));
const QuotesListPage = lazy(() => import("./pages/QuotesPage").then((module) => ({ default: module.QuotesListPage })));
const QuoteEditorPage = lazy(() => import("./pages/QuotesPage").then((module) => ({ default: module.QuoteEditorPage })));
const FacturesListPage = lazy(() => import("./pages/FacturesListPage"));
const FactureFormPage = lazy(() => import("./pages/FactureFormPage"));
const FactureDetailPage = lazy(() => import("./pages/FactureDetailPage"));
const BookingRequestsPage = lazy(() => import("./pages/BookingRequestsPage"));
const BookingRequestDetailPage = lazy(() => import("./pages/BookingRequestDetailPage"));
const MobileReservationEditorPage = lazy(() => import("./pages/MobileReservationEditorPage"));
const DesktopReservationDialog = lazy(() => import("./pages/shared/DesktopReservationDialog"));
const CalendrierPage = lazy(() => import("./pages/CalendrierPage"));
const MultiCalendarPage = lazy(() => import("./pages/MultiCalendarPage"));
const StatisticsPage = lazy(() => import("./pages/StatisticsPage"));
const ReportsPage = lazy(() => import("./features/finance/reports/ReportsPage"));
const PersonalExpensesPage = lazy(() => import("./pages/PersonalExpensesPage"));
const ProfessionalExpensesPage = lazy(() => import("./pages/ProfessionalExpensesPage"));
const PurchaseInvoicesPage = lazy(() => import("./pages/PurchaseInvoicesPage"));
const SandboxWorkshopPage = lazy(() => import("./pages/SandboxWorkshopPage"));
const SeasonRatesPage = lazy(() => import("./pages/SeasonRatesPage"));
const SettingsPage = lazy(() => import("./features/settings"));
const BookingChannelSettings = lazy(() => import("./pages/settings/BookingChannelSettings"));
const AppearanceSettings = lazy(() => import("./pages/AppearanceSettings"));
const NotificationSettings = lazy(() => import("./pages/settings/NotificationSettings"));
const IntervenantsPage = lazy(() => import("./pages/IntervenantsPage"));
const JournalsPage = lazy(() => import("./pages/journals/JournalsPage"));
const TodayPage = lazy(() => import("./pages/TodayPage"));
const OperationsPrintPage = lazy(() => import("./pages/OperationsPrintPage"));
const TasksPage = lazy(() => import("./pages/TasksPage"));
const CleaningPage = lazy(() => import("./pages/CleaningPage"));
const PlanningPage = lazy(() => import("./pages/PlanningPage"));
const SharedPlanningsPage = lazy(() => import("./pages/tasks/PlanningOrganizationsPanel"));
const PublicPlanningRelayPage = lazy(() => import("./pages/PublicPlanningRelayPage"));
const OnboardingPage = lazy(() => import("./pages/OnboardingPage"));
const ClientOnboardingPage = lazy(() => import("./pages/ClientOnboardingPage"));
const ProductSettingsPage = lazy(() => import("./pages/ProductSettingsPage"));
const BillingPage = lazy(() => import("./features/billing"));
const PlatformBillingPage = lazy(() => import("./features/platformAdministration"));
const openNewClientWorkspace = () => window.location.assign("/aujourdhui");
const nahoPresentationHref = window.location.hostname === "app.naho-app.fr" ? "https://naho-app.fr/" : "/decouvrir";
const nahoDemoHref = "/demo";

type RecentImportedReservationsCountPayload = {
  count: number;
  since: string;
};

type PendingBookingRequestsCountPayload = {
  count: number;
};

type IcalAutoSyncResultSummary = {
  created_count: number;
  updated_count: number;
  pump_follow_up?: {
    status: "success" | "error";
    message: string;
  };
};

type IcalAutoSyncResponse = {
  status: "success" | "skipped-disabled" | "skipped-no-sources" | "skipped-recent" | "shared-running";
  summary: IcalAutoSyncResultSummary | null;
  message: string;
};

type PumpHealthNotice = {
  status: "connected" | "stale" | "auth_required" | "refresh_failed" | "disabled";
  tone: "success" | "warning" | "danger" | "neutral";
  label: string;
  summary: string;
};

type LoginResult = ServerAuthSession;

const ICAL_AUTO_SYNC_SESSION_KEY = "ical-auto-sync-attempted";
const ICAL_AUTO_SYNC_TIMEOUT_MS = 15_000;
let appLoadIcalAutoSyncPromise: Promise<IcalAutoSyncResponse> | null = null;

const readSessionStorageItem = (key: string) => {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeSessionStorageItem = (key: string, value: string) => {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Safari peut refuser le storage dans certains contextes; on ignore et on continue.
  }
};

const formatSessionDurationLabel = (hours: number) => {
  if (hours % 24 === 0) {
    const days = hours / 24;
    return `${days} jour${days > 1 ? "s" : ""}`;
  }
  return `${hours} heure${hours > 1 ? "s" : ""}`;
};

const buildIcalAutoSyncNotice = (result: IcalAutoSyncResponse): AppNotice => {
  if ((result.status === "success" || result.status === "shared-running") && result.summary) {
    const pumpNotice =
      result.summary.pump_follow_up?.status === "success"
        ? " · Pump relancé"
        : result.summary.pump_follow_up?.status === "error"
          ? " · Pump auto en échec"
          : "";

    if (result.summary.pump_follow_up?.status === "error") {
      return {
        label: "iCal",
        tone: "warning",
        message:
          result.summary.created_count <= 0 && result.summary.updated_count <= 0
            ? `iCal a jour${pumpNotice}`
            : `${result.summary.created_count} ajout(s), ${result.summary.updated_count} mise(s) a jour${pumpNotice}`,
        timeoutMs: 5_200,
      };
    }

    if (result.summary.created_count <= 0 && result.summary.updated_count <= 0) {
      return {
        label: "iCal",
        tone: "success",
        message: `iCal a jour${pumpNotice}`,
        timeoutMs: 4_200,
      };
    }

    return {
      label: "iCal",
      tone: "success",
      message: `${result.summary.created_count} ajout(s), ${result.summary.updated_count} mise(s) a jour${pumpNotice}`,
      timeoutMs: 4_200,
    };
  }

  if (result.status === "skipped-no-sources") {
    return {
      label: "iCal",
      tone: "neutral",
      message: "Aucune source iCal active",
      timeoutMs: 2_600,
    };
  }

  if (result.status === "skipped-recent") {
    return {
      label: "iCal",
      tone: "neutral",
      message: "Import iCal recent deja lance",
      timeoutMs: 2_600,
    };
  }

  if (result.status === "shared-running") {
    return {
      label: "iCal",
      tone: "neutral",
      message: "Import iCal deja en cours",
      timeoutMs: 2_600,
    };
  }

  return {
    label: "iCal",
    tone: "neutral",
    message: "Import iCal auto desactive",
    timeoutMs: 2_600,
  };
};

const getAppLoadIcalAutoSyncPromise = () => {
  if (typeof window === "undefined") return null;
  if (readSessionStorageItem(ICAL_AUTO_SYNC_SESSION_KEY) !== "1") {
    writeSessionStorageItem(ICAL_AUTO_SYNC_SESSION_KEY, "1");
  }

  if (!appLoadIcalAutoSyncPromise) {
    appLoadIcalAutoSyncPromise = new Promise<IcalAutoSyncResponse>((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        reject(new Error("Le chargement iCal prend trop de temps."));
      }, ICAL_AUTO_SYNC_TIMEOUT_MS);

      apiFetch<IcalAutoSyncResponse>("/settings/ical/auto-sync", {
        method: "POST",
      })
        .then(resolve)
        .catch(reject)
        .finally(() => {
          window.clearTimeout(timeoutId);
        });
    });
  }

  return appLoadIcalAutoSyncPromise;
};

type AuthScreenProps = {
  session: ServerAuthSession | null;
  loginId: string;
  password: string;
  error: string | null;
  submitting: boolean;
  onLoginIdChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  resetToken: string | null;
};

const AuthScreen = ({ session, loginId, password, error, submitting, onLoginIdChange, onPasswordChange, onSubmit, resetToken }: AuthScreenProps) => {
  const [mode, setMode] = useState<"login" | "request" | "reset">(resetToken ? "reset" : "login");
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [recoveryIdentifier, setRecoveryIdentifier] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<{ available: boolean }>("/auth/password-recovery")
      .then((result) => setRecoveryAvailable(result.available))
      .catch(() => setRecoveryAvailable(false));
  }, []);

  const requestReset = async () => {
    setRecoveryBusy(true); setRecoveryError(null); setRecoveryNotice(null);
    try {
      const result = await apiFetch<{ message: string }>("/auth/password-reset/request", {
        method: "POST", json: { identifier: recoveryIdentifier },
      });
      setRecoveryNotice(result.message);
    } catch (reason) {
      setRecoveryError(reason instanceof Error ? reason.message : "Impossible d’envoyer le lien de récupération.");
    } finally { setRecoveryBusy(false); }
  };

  const confirmReset = async () => {
    if (!resetToken) return setRecoveryError("Le lien de réinitialisation est incomplet.");
    if (newPassword.length < 12) return setRecoveryError("Le mot de passe doit contenir au moins 12 caractères.");
    if (newPassword !== confirmPassword) return setRecoveryError("Les deux mots de passe ne correspondent pas.");
    setRecoveryBusy(true); setRecoveryError(null); setRecoveryNotice(null);
    try {
      await apiFetch("/auth/password-reset/confirm", { method: "POST", json: { token: resetToken, password: newPassword } });
      window.history.replaceState({}, "", "/");
      setNewPassword(""); setConfirmPassword(""); setMode("login");
      setRecoveryNotice("Mot de passe modifié. Vous pouvez maintenant vous connecter.");
    } catch (reason) {
      setRecoveryError(reason instanceof Error ? reason.message : "Impossible de modifier le mot de passe.");
    } finally { setRecoveryBusy(false); }
  };

  return <main className="auth-shell">
    <section className="card auth-card">
      <a className="auth-card__product" href={nahoPresentationHref}><img src="/naho-mark.svg" alt="" /> <span>Naho</span></a>
      <div className="auth-card__eyebrow">Votre espace de gestion</div>
      <h1 className="auth-card__title">{mode === "request" ? "Mot de passe oublié" : mode === "reset" ? "Nouveau mot de passe" : "Connexion requise"}</h1>
      {mode === "login" ? <>
        <p className="auth-card__text">Saisissez votre identifiant personnel ou votre adresse e-mail, puis votre mot de passe.</p>
        <label className="field">Identifiant ou e-mail<input value={loginId} onChange={(event) => onLoginIdChange(event.target.value)} disabled={submitting} autoComplete="username" autoFocus /></label>
        <label className="field">Mot de passe<input type="password" autoComplete="current-password" value={password} onChange={(event) => onPasswordChange(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); onSubmit(); } }} disabled={submitting} /></label>
        <div className="field-hint">Session par défaut: {formatSessionDurationLabel(session?.sessionDurationHours ?? 24 * 7)}.</div>
        {error ? <div className="note" style={{ marginTop: 12 }}>{error}</div> : null}
        {recoveryNotice ? <div className="note note--success" style={{ marginTop: 12 }}>{recoveryNotice}</div> : null}
        <div className="actions" style={{ marginTop: 16 }}>
          <button type="button" onClick={onSubmit} disabled={submitting || !loginId.trim() || !password.trim()}>{submitting ? "Connexion..." : "Se connecter"}</button>
          {recoveryAvailable ? <button type="button" className="secondary" onClick={() => { setRecoveryError(null); setRecoveryNotice(null); setRecoveryIdentifier(loginId); setMode("request"); }}>Mot de passe oublié ?</button> : null}
        </div>
        <p className="auth-card__discover">Vous découvrez Naho ? <a href={nahoPresentationHref}>Voir la présentation</a> · <a href={nahoDemoHref}>Essayer la démo</a></p>
      </> : mode === "request" ? <>
        <p className="auth-card__text">Indiquez votre identifiant ou votre adresse e-mail. Si le compte est actif et possède un e-mail, vous recevrez un lien valable 30 minutes.</p>
        <label className="field">Identifiant ou e-mail<input value={recoveryIdentifier} onChange={(event) => setRecoveryIdentifier(event.target.value)} disabled={recoveryBusy} autoComplete="username" autoFocus /></label>
        {recoveryError ? <div className="note" style={{ marginTop: 12 }}>{recoveryError}</div> : null}
        {recoveryNotice ? <div className="note note--success" style={{ marginTop: 12 }}>{recoveryNotice}</div> : null}
        <div className="actions" style={{ marginTop: 16 }}><button type="button" onClick={() => void requestReset()} disabled={recoveryBusy || !recoveryIdentifier.trim()}>{recoveryBusy ? "Envoi…" : "Envoyer le lien"}</button><button type="button" className="secondary" onClick={() => { setRecoveryError(null); setRecoveryNotice(null); setMode("login"); }}>Retour</button></div>
      </> : <>
        <p className="auth-card__text">Choisissez un mot de passe personnel d’au moins 12 caractères.</p>
        <label className="field">Nouveau mot de passe<input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} disabled={recoveryBusy} autoFocus /></label>
        <label className="field">Confirmation<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} disabled={recoveryBusy} /></label>
        {recoveryError ? <div className="note" style={{ marginTop: 12 }}>{recoveryError}</div> : null}
        <div className="actions" style={{ marginTop: 16 }}><button type="button" onClick={() => void confirmReset()} disabled={recoveryBusy || newPassword.length < 12 || !confirmPassword}>{recoveryBusy ? "Modification…" : "Modifier le mot de passe"}</button></div>
      </>}
    </section>
  </main>;
};

const AmountsAccess = ({ allowed, children }: { allowed: boolean; children: ReactNode }) =>
  allowed ? children : (
    <section className="card access-restricted">
      <h1>Accès restreint</h1>
      <p>Votre profil ne permet pas de consulter les montants en euros.</p>
    </section>
  );

const PageAccess = ({ allowed, children }: { allowed: boolean; children: ReactNode }) =>
  allowed ? children : (
    <section className="card access-restricted">
      <h1>Page non autorisée</h1>
      <p>Cette page n’est pas activée pour votre utilisateur.</p>
    </section>
  );

const App = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [authSession, setAuthSession] = useState<ServerAuthSession | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [startupAttempt, setStartupAttempt] = useState(0);
  const [authPassword, setAuthPassword] = useState("");
  const [authLoginId, setAuthLoginId] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [recentImportedReservationsCount, setRecentImportedReservationsCount] = useState(0);
  const [pendingBookingRequestsCount, setPendingBookingRequestsCount] = useState(0);
  const [appNotice, setAppNotice] = useState<(AppNotice & { id: number }) | null>(null);
  const [pumpHealthNotice, setPumpHealthNotice] = useState<PumpHealthNotice | null>(null);
  const [installationConfig, setInstallationConfig] = useState<PublicInstallationConfig | null>(null);
  const [todayActionBarHost, setTodayActionBarHost] = useState<HTMLDivElement | null>(null);
  const isAuthenticated = authSession?.authenticated ?? false;
  const isAuthRequired = authSession?.required ?? false;
  const currentUser = authSession?.user ?? null;
  const currentUserId = currentUser?.id;
  useEffect(() => {
    if (currentUserId) void clearPushOnAccountChange(currentUserId).catch(() => undefined);
  }, [currentUserId]);
  const canViewAmounts = currentUser?.permissions.canViewAmounts ?? true;
  const canWrite = currentUser?.permissions.canWrite ?? true;
  const canAccessPage = (page: AppPageId) => !currentUser || currentUser.permissions.isOwner || currentUser.pageAccess.includes(page);
  const canAccessSettings = canAccessPage("settings");
  const canAccessLodging = canAccessPage("gites") && canViewAmounts;
  const moduleEnabled = (module: ModuleKey) => installationConfig?.modules[module] === true;
  const canAccessCalendars = canAccessPage("calendar") && moduleEnabled("reservations");
  const canAccessReports = canAccessPage("statistics") && moduleEnabled("finances") && canViewAmounts;
  const canAccessPlannings = canAccessPage("planning_relay") && moduleEnabled("worker_planning");
  const canManagePlannings = canAccessPlannings && (!currentUser || currentUser.permissions.isOwner || (currentUser.status !== "worker" && canWrite));
  const journalAccess = {
    imports: canAccessSettings,
    rappels: canManagePlannings,
    interventions: canAccessSettings && canAccessPlannings && canViewAmounts,
    airbnb: canAccessReports,
    smartlife: canAccessSettings && moduleEnabled("smart_life") && (!currentUser || currentUser.permissions.isOwner),
  };
  const canAccessJournals = Object.values(journalAccess).some(Boolean);
  const isContratsSection =
    location.pathname === "/contrats" ||
    location.pathname.startsWith("/contrats/");
  const isQuotesSection = location.pathname === "/devis" || location.pathname.startsWith("/devis/");
  const isFacturesSection =
    location.pathname === "/factures" ||
    location.pathname.startsWith("/factures/");
  const isReservationsSection =
    location.pathname === "/reservations" ||
    location.pathname.startsWith("/reservations/");
  const isBookingRequestsSection =
    location.pathname === "/demandes" ||
    location.pathname.startsWith("/demandes/");
  const isTodaySection =
    location.pathname === "/aujourdhui" ||
    location.pathname.startsWith("/aujourdhui/");
  const isCalendarSection =
    location.pathname === "/calendrier" ||
    location.pathname.startsWith("/calendrier/");
  const tasksSearch = new URLSearchParams(location.search);
  const legacyTasksView = tasksSearch.get("view");
  const legacyTasksPath = legacyTasksView === "cleaning" ? "/menages" : legacyTasksView === "plannings" ? "/plannings/partages" : null;
  tasksSearch.delete("view");
  const isStatsSection =
    location.pathname === "/statistiques" ||
    location.pathname.startsWith("/statistiques/");
  const isExpensesSection =
    location.pathname === "/frais-personnels" ||
    location.pathname.startsWith("/frais-personnels/");
  const isProfessionalExpensesSection =
    location.pathname === "/frais-professionnels" ||
    location.pathname.startsWith("/frais-professionnels/");
  const isSeasonRatesSection =
    location.pathname === "/tarifs" ||
    location.pathname.startsWith("/tarifs/");
  const isInterventionsSection =
    location.pathname === "/interventions" ||
    location.pathname.startsWith("/interventions/");
  const isSettingsSection =
    location.pathname === "/parametres" ||
    location.pathname.startsWith("/parametres/");
  const navItems = [
    {
      to: "/aujourdhui",
      pageId: "today" as const,
      label: "Aujourd'hui",
      isActive: isTodaySection,
      module: "reservations" as const,
    },
    {
      to: "/calendrier",
      pageId: "calendar" as const,
      label: "Calendrier",
      isActive: isCalendarSection,
      module: "reservations" as const,
    },
    {
      to: "/multicalendrier",
      pageId: "calendar" as const,
      label: "Multicalendrier",
      isActive: location.pathname === "/multicalendrier",
      module: "reservations" as const,
    },
    {
      to: "/reservations",
      pageId: "reservations" as const,
      label: "Réservations",
      isActive: isReservationsSection,
      module: "reservations" as const,
    },
    {
      to: "/demandes",
      pageId: "booking_requests" as const,
      label: "Demandes",
      isActive: isBookingRequestsSection,
      module: "reservations" as const,
    },
    {
      to: "/menages",
      pageId: "planning_relay" as const,
      label: "Ménages",
      isActive: location.pathname === "/menages" || location.pathname === "/menages/",
      module: "worker_planning" as const,
    },
    {
      to: "/taches",
      pageId: "planning_relay" as const,
      label: "Tâches",
      isActive: location.pathname === "/taches" || location.pathname === "/taches/",
      module: "worker_planning" as const,
    },
    {
      to: "/plannings",
      pageId: "planning_relay" as const,
      label: "Plannings",
      isActive: location.pathname === "/plannings" || location.pathname.startsWith("/plannings/"),
      module: "worker_planning" as const,
    },
    {
      to: "/contrats",
      pageId: "contracts" as const,
      label: "Contrats",
      isActive: isContratsSection,
      requiresAmounts: true,
      module: "contracts" as const,
    },
    {
      to: "/devis",
      pageId: "contracts" as const,
      label: "Devis",
      isActive: isQuotesSection,
      requiresAmounts: true,
      module: "contracts" as const,
    },
    {
      to: "/factures",
      pageId: "invoices" as const,
      label: "Factures",
      isActive: isFacturesSection,
      requiresAmounts: true,
      module: "invoices" as const,
    },
    {
      to: lodgingSettingsPath,
      pageId: "gites" as const,
      label: "Hébergements",
      isActive: location.pathname === lodgingSettingsPath,
      requiresAmounts: true,
    },
    {
      to: "/frais-professionnels",
      pageId: "professional_expenses" as const,
      label: "Frais professionnels",
      isActive: isProfessionalExpensesSection,
      requiresAmounts: true,
      module: "finances" as const,
    },
    {
      to: "/frais-personnels",
      pageId: "personal_expenses" as const,
      label: "Frais personnels",
      isActive: isExpensesSection,
      requiresAmounts: true,
      module: "personal_expenses" as const,
    },
    {
      to: "/statistiques",
      pageId: "statistics" as const,
      label: "Statistiques",
      isActive: isStatsSection,
      requiresAmounts: true,
      module: "finances" as const,
    },
    {
      to: "/rapports",
      pageId: "statistics" as const,
      label: "Rapports",
      isActive: location.pathname === "/rapports" || location.pathname.startsWith("/rapports/"),
      requiresAmounts: true,
      module: "finances" as const,
    },
    {
      to: "/tarifs",
      pageId: "rates" as const,
      label: "Tarifs",
      isActive: isSeasonRatesSection,
      requiresAmounts: true,
      module: "reservations" as const,
    },
    {
      to: "/interventions",
      pageId: "settings" as const,
      label: "À payer par intervenant",
      isActive: isInterventionsSection,
      requiresAmounts: true,
      module: "worker_planning" as const,
    },
    {
      to: "/parametres",
      pageId: "settings" as const,
      label: "Paramètres",
      isActive: isSettingsSection,
    },
  ];
  const visibleNavItems = navItems.filter((item) => canAccessPage(item.pageId) && !(item.requiresAmounts && !canViewAmounts) && (!("module" in item) || moduleEnabled(item.module as ModuleKey)));
  const bookingRequestsBadgeLabel =
    pendingBookingRequestsCount > 0
      ? `${pendingBookingRequestsCount} demande${pendingBookingRequestsCount > 1 ? "s" : ""} à traiter`
      : null;

  const pushAppNotice = useCallback((notice: AppNotice) => {
    setAppNotice({
      ...notice,
      id: Date.now() + Math.random(),
    });
  }, []);
  const submitLogin = async () => {
    if (!authLoginId.trim() || !authPassword.trim()) {
      setAuthError("Renseigne ton identifiant ou ton e-mail et ton mot de passe.");
      return;
    }

    setAuthSubmitting(true);
    setAuthError(null);
    try {
      const payload = await apiFetch<LoginResult>("/auth/login", {
        method: "POST",
        json: { loginId: authLoginId, password: authPassword },
      });
      setCurrentAuthUser(payload.user);
      setAuthSession(payload);
      const config = await apiFetch<PublicInstallationConfig>("/installation/public-config");
      setInstallationConfig(config);
      setAuthPassword("");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setAuthError("Identifiant ou mot de passe invalide.");
      } else {
        setAuthError(error instanceof Error ? error.message : "Impossible d'ouvrir la session.");
      }
    } finally {
      setAuthSubmitting(false);
    }
  };

  const logout = async () => {
    await disableDeviceNotifications().catch(() => undefined);
    try {
      await apiFetch("/auth/logout", { method: "POST" });
    } catch {
      // Le cookie local doit être considéré perdu même si la session serveur n'a pas pu être détruite.
    } finally {
      setAuthSession((current) =>
        current
          ? {
              ...current,
              authenticated: false,
              sessionExpiresAt: null,
              user: null,
            }
          : {
              required: true,
              authenticated: false,
              passwordConfigured: true,
              sessionDurationHours: 24 * 7,
              sessionExpiresAt: null,
              user: null,
            }
      );
      setCurrentAuthUser(null);
      setAuthPassword("");
      setAuthError(null);
    }
  };

  const loadRecentImportedReservationsCount = useCallback(async (signal?: AbortSignal) => {
    try {
      const payload = await apiFetch<RecentImportedReservationsCountPayload>("/reservations/recent-imports/count", {
        signal,
      });
      setRecentImportedReservationsCount(Math.max(0, Number(payload.count) || 0));
    } catch (error) {
      if (!isAbortError(error)) {
        setRecentImportedReservationsCount(0);
        console.error(error);
      }
    }
  }, []);

  const loadPendingBookingRequestsCount = useCallback(async (signal?: AbortSignal) => {
    try {
      const payload = await apiFetch<PendingBookingRequestsCountPayload>("/booking-requests/pending/count", {
        signal,
      });
      setPendingBookingRequestsCount(Math.max(0, Number(payload.count) || 0));
    } catch (error) {
      if (!isAbortError(error)) {
        setPendingBookingRequestsCount(0);
        console.error(error);
      }
    }
  }, []);

  const loadPumpHealth = useCallback(async (signal?: AbortSignal) => {
    try {
      const payload = await apiFetch<PumpHealthNotice>("/settings/pump/health", { signal });
      setPumpHealthNotice(payload);
    } catch (error) {
      if (!isAbortError(error)) {
        setPumpHealthNotice({
          status: "refresh_failed",
          tone: "danger",
          label: "Pump indisponible",
          summary: "Impossible de charger l'etat Pump.",
        });
        console.error(error);
      }
    }
  }, []);

  useEffect(() => {
    if (!installationConfig || typeof document === "undefined") return;
    const organization = installationConfig.organization;
    document.title = `${organization.publicDisplayName || organization.tradeName || "Votre espace"} · Naho`;
    const existing = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (organization.faviconUrl) {
      const link = existing ?? document.createElement("link");
      link.rel = "icon";
      link.href = organization.faviconUrl;
      if (!existing) document.head.appendChild(link);
    } else {
      if (existing) existing.href = "/naho-mark.svg";
    }
  }, [installationConfig]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    setAuthLoading(true);
    setStartupError(null);
    Promise.all([
      apiFetch<ServerAuthSession>("/auth/session", { signal: controller.signal }),
      apiFetch<PublicInstallationConfig>("/installation/public-config", { signal: controller.signal }),
    ])
      .then(([session, config]) => {
        if (!active) return;
        setCurrentAuthUser(session.user);
        setAuthSession(session);
        setInstallationConfig(config);
        setAuthError(null);
      })
      .catch((error) => {
        if (!active) return;
        setStartupError(isAbortError(error)
          ? "Le serveur met trop de temps à répondre. Réessayez dans quelques instants."
          : "Impossible de vérifier la session pour le moment. Réessayez dans quelques instants.");
      })
      .finally(() => {
        window.clearTimeout(timeout);
        controller.abort();
        if (active) {
          setAuthLoading(false);
        }
      });

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [startupAttempt]);

  useEffect(() => {
    const handleAuthRequired = () => {
      setAuthSession((current) =>
        current
          ? {
              ...current,
              required: true,
              authenticated: false,
              sessionExpiresAt: null,
              user: null,
            }
          : {
              required: true,
              authenticated: false,
              passwordConfigured: true,
              sessionDurationHours: 24 * 7,
              sessionExpiresAt: null,
              user: null,
            }
      );
      setCurrentAuthUser(null);
      setAuthError("La session a expiré. Reconnecte-toi.");
    };

    window.addEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired as EventListener);
    return () => {
      window.removeEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired as EventListener);
    };
  }, []);

  useEffect(() => {
    if (authLoading || !isAuthenticated) return;
    const controller = new AbortController();
    const refreshRecentImports = () => {
      if (moduleEnabled("reservations") && canAccessPage("reservations")) {
        void loadRecentImportedReservationsCount(controller.signal);
      }
    };
    refreshRecentImports();
    if (moduleEnabled("reservations") && canAccessPage("booking_requests")) void loadPendingBookingRequestsCount(controller.signal);
    if (moduleEnabled("pump_airbnb") && canAccessSettings) void loadPumpHealth(controller.signal);
    const pollId = window.setInterval(() => {
      if (moduleEnabled("pump_airbnb") && canAccessSettings) void loadPumpHealth();
      if (moduleEnabled("reservations") && canAccessPage("booking_requests")) void loadPendingBookingRequestsCount();
    }, 60_000);

    window.addEventListener(RECENT_IMPORTS_CHANGED_EVENT, refreshRecentImports);
    const handleBookingRequestsChanged = () => {
      void loadPendingBookingRequestsCount();
    };
    window.addEventListener(BOOKING_REQUESTS_CHANGED_EVENT, handleBookingRequestsChanged);

    return () => {
      controller.abort();
      window.clearInterval(pollId);
      window.removeEventListener(RECENT_IMPORTS_CHANGED_EVENT, refreshRecentImports);
      window.removeEventListener(BOOKING_REQUESTS_CHANGED_EVENT, handleBookingRequestsChanged);
    };
  }, [authLoading, canAccessSettings, currentUser, isAuthenticated, installationConfig, loadPendingBookingRequestsCount, loadPumpHealth, loadRecentImportedReservationsCount]);

  useEffect(() => {
    if (authLoading || !isAuthenticated || !canWrite || !canAccessSettings || !moduleEnabled("ical")) return;
    if (typeof window === "undefined") return;
    const hasAttempted = readSessionStorageItem(ICAL_AUTO_SYNC_SESSION_KEY) === "1";
    if (hasAttempted && !appLoadIcalAutoSyncPromise) return;
    let active = true;

    const runAutoSync = async () => {
      pushAppNotice({
        label: "iCal",
        tone: "neutral",
        message: "Import iCal...",
        timeoutMs: null,
      });

      try {
        const promise = getAppLoadIcalAutoSyncPromise();
        if (!promise) return;
        const result = await promise;
        if (!active) return;
        pushAppNotice(buildIcalAutoSyncNotice(result));
        if (result.status === "success" || result.status === "shared-running") {
          void loadRecentImportedReservationsCount();
        }
      } catch (error) {
        if (!active) return;
        pushAppNotice({
          label: "iCal",
          tone: isAbortError(error) ? "neutral" : "error",
          message: isAbortError(error) ? "Import iCal interrompu" : error instanceof Error ? error.message : "Echec import iCal",
          timeoutMs: 5_200,
          role: isAbortError(error) ? "status" : "alert",
        });
      }
    };

    void runAutoSync();

    return () => {
      active = false;
    };
  }, [authLoading, canAccessSettings, canWrite, installationConfig, isAuthenticated, loadRecentImportedReservationsCount, pushAppNotice]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleAppNotice = (event: Event) => {
      const notice = (event as CustomEvent<AppNotice>).detail;
      if (!notice) return;
      pushAppNotice(notice);
    };

    window.addEventListener(APP_NOTICE_EVENT, handleAppNotice as EventListener);
    return () => {
      window.removeEventListener(APP_NOTICE_EVENT, handleAppNotice as EventListener);
    };
  }, [pushAppNotice]);

  useEffect(() => {
    if (!appNotice || !appNotice.timeoutMs) return;
    const noticeId = appNotice.id;

    const timeoutId = window.setTimeout(() => {
      setAppNotice((current) => (current?.id === noticeId ? null : current));
    }, appNotice.timeoutMs);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [appNotice]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const rootStyle = document.documentElement.style;

    const updateViewportCssVars = () => {
      const visualViewport = window.visualViewport;
      const viewportHeight = Math.round(visualViewport?.height ?? window.innerHeight);
      const viewportOffsetBottom = Math.max(
        0,
        Math.round(window.innerHeight - (visualViewport?.height ?? window.innerHeight) - (visualViewport?.offsetTop ?? 0))
      );

      rootStyle.setProperty("--app-height", `${viewportHeight}px`);
      rootStyle.setProperty("--viewport-offset-bottom", `${viewportOffsetBottom}px`);
    };

    updateViewportCssVars();

    window.addEventListener("resize", updateViewportCssVars, { passive: true });
    window.visualViewport?.addEventListener("resize", updateViewportCssVars);
    window.visualViewport?.addEventListener("scroll", updateViewportCssVars);

    return () => {
      window.removeEventListener("resize", updateViewportCssVars);
      window.visualViewport?.removeEventListener("resize", updateViewportCssVars);
      window.visualViewport?.removeEventListener("scroll", updateViewportCssVars);
    };
  }, []);

  const renderNavLabel = (item: { to: string; label: string; mobileLabel?: string }) => (
    <span className={`nav-item-label${item.to === "/demandes" ? " nav-item-label--with-badge" : ""}`}>
      <span className="nav__label">{item.mobileLabel ?? item.label}</span>
      {item.to === "/demandes" && pendingBookingRequestsCount > 0 ? (
        <span
          className="nav-badge nav-badge--reservation"
          aria-label={bookingRequestsBadgeLabel ?? undefined}
          title={bookingRequestsBadgeLabel ?? undefined}
        >
          {pendingBookingRequestsCount}
        </span>
      ) : null}
    </span>
  );

  if (location.pathname.startsWith("/r/") || location.pathname.startsWith("/relais/")) {
    return (
      <Suspense fallback={<main className="public-relay-state">Chargement du planning…</main>}>
        <Routes>
          <Route path="/r/:token" element={<PublicPlanningRelayPage />} />
          <Route path="/relais/:token" element={<PublicPlanningRelayPage />} />
        </Routes>
      </Suspense>
    );
  }

  if (authLoading || startupError || !installationConfig) {
    return (
      <main className="auth-shell">
        <section className="card auth-card">
          <div className="auth-card__eyebrow">Protection serveur</div>
          <h1 className="auth-card__title">{startupError ? "Connexion au serveur interrompue" : "Vérification de session"}</h1>
          {startupError ? <>
            <p className="auth-card__text" role="alert">{startupError}</p>
            <button type="button" onClick={() => {
              setStartupError(null);
              setAuthLoading(true);
              setStartupAttempt((attempt) => attempt + 1);
            }}>Réessayer</button>
          </> : <p className="auth-card__text">Le serveur vérifie si une session valide existe déjà.</p>}
        </section>
      </main>
    );
  }

  if (!installationConfig.setupComplete) {
    return <Suspense fallback={<main className="auth-shell">Chargement de l’assistant…</main>}><OnboardingPage existingInstallation={installationConfig.existingInstallation === true} onComplete={() => window.location.reload()} /></Suspense>;
  }

  if (isAuthRequired && !isAuthenticated) {
    return (
      <AuthScreen
        session={authSession}
        loginId={authLoginId}
        password={authPassword}
        error={authError}
        submitting={authSubmitting}
        onLoginIdChange={setAuthLoginId}
        onPasswordChange={setAuthPassword}
        onSubmit={() => void submitLogin()}
        resetToken={location.pathname === "/reset-password" ? new URLSearchParams(location.search).get("token") : null}
      />
    );
  }

  if (location.pathname.startsWith("/admin")) {
    return (
      <Suspense fallback={<main className="admin-loading admin-loading--screen">Chargement de l’administration…</main>}>
        <PlatformBillingPage currentUser={currentUser} onLogout={() => void logout()} />
      </Suspense>
    );
  }

  if (installationConfig.clientOnboardingRequired) {
    if (!currentUser?.permissions.isOwner) return <main className="auth-shell"><section className="card auth-card"><h1>Votre espace prend forme</h1><p>Le propriétaire du compte termine la configuration. Vous pourrez accéder à l’application juste après.</p><button type="button" onClick={() => void logout()}>Se déconnecter</button></section></main>;
    return <Suspense fallback={<main className="auth-shell">Préparation de votre espace…</main>}><ClientOnboardingPage onComplete={openNewClientWorkspace} onLogout={() => void logout()} /></Suspense>;
  }

  const reservationDialog = getReservationDialogRoute(location);
  const pageLocation = reservationDialog?.background ?? location;
  const closeReservationDialog = () => {
    if (!reservationDialog) return;
    if (reservationDialog.canGoBack) navigate(-1);
    else navigate(reservationDialog.background, { replace: true, state: reservationDialog.background.state });
  };

  return (
    <div className={`app${canWrite ? "" : " app--read-only"}${canViewAmounts ? "" : " app--amounts-hidden"}`}>
      <DockNavigation
        headerActionsRef={setTodayActionBarHost}
        brand={<div className="brand naho-app-brand">
          <a className="naho-app-brand__product" href={nahoPresentationHref} aria-label="Naho, présentation du logiciel"><img src="/naho-mark.svg" alt="" /><span>Naho</span></a>
          <span className="naho-app-brand__separator" aria-hidden="true" />
          {installationConfig.organization.logoUrl ? <img className="brand-logo" src={installationConfig.organization.logoUrl} alt={installationConfig.organization.publicDisplayName || installationConfig.organization.tradeName} /> : <strong>{installationConfig.organization.publicDisplayName || installationConfig.organization.tradeName}</strong>}
          {moduleEnabled("pump_airbnb") && pumpHealthNotice ? <span
            className={`pump-indicator pump-indicator--${pumpHealthNotice.tone}`}
            title={`Pump: ${pumpHealthNotice.label}. ${pumpHealthNotice.summary}`}
            aria-label={`Statut Pump: ${pumpHealthNotice.label}`}
          ><span className={`pump-indicator__dot pump-indicator__dot--${pumpHealthNotice.tone}`} aria-hidden="true" /></span> : null}
        </div>}
        items={[...visibleNavItems, ...(canAccessJournals ? [{
          to: "/journaux",
          label: "Journaux",
          isActive: location.pathname === "/journaux",
        }] : []), {
          to: "/compte/apparence",
          label: "Apparence",
          isActive: location.pathname === "/compte/apparence",
        }]}
        settingsMenu={getSettingsMenu({
          pathname: location.pathname,
          search: location.search,
          canAccessSettings,
          canAccessWidgets: canAccessPage("today"),
          canAccessLodging,
          isOwner: currentUser?.permissions.isOwner === true,
        })}
        renderLabel={renderNavLabel}
        userName={currentUser?.displayName}
        userTitle={currentUser?.status === "owner" ? "Propriétaire" : currentUser?.status === "worker" ? "Intervenant" : currentUser ? "Utilisateur personnalisé" : undefined}
        canWrite={canWrite}
        canViewAmounts={canViewAmounts}
        canLogout={isAuthRequired}
        logout={() => void logout()}
        sessionExpiresAt={authSession?.sessionExpiresAt}
        reservationCount={recentImportedReservationsCount}
        requestsCount={pendingBookingRequestsCount}
      />
      <main className="content">
        <Suspense fallback={<div className="card">Chargement...</div>}>
          <Routes location={pageLocation}>
            <Route path="/" element={<Navigate to={visibleNavItems[0]?.to ?? "/aujourdhui"} replace />} />
            <Route path="/aujourdhui" element={<PageAccess allowed={canAccessPage("today")}><TodayPage
              currentUser={currentUser}
              actionBarHost={todayActionBarHost}
              tasksEnabled={moduleEnabled("worker_planning")}
              reportsEnabled={canAccessReports}
              calendarShortcutsEnabled={canAccessCalendars}
              smsEnabled={moduleEnabled("sms")}
            /></PageAccess>} />
            <Route path="/gites" element={<Navigate to={{ pathname: lodgingSettingsPath, search: location.search, hash: location.hash }} replace />} />
            <Route path="/demandes" element={<PageAccess allowed={canAccessPage("booking_requests")}><BookingRequestsPage /></PageAccess>} />
            <Route path="/demandes/:requestId" element={<PageAccess allowed={canAccessPage("booking_requests")}><BookingRequestDetailPage /></PageAccess>} />
            <Route path="/contrats" element={<PageAccess allowed={canAccessPage("contracts")}><AmountsAccess allowed={canViewAmounts}><ContratsListPage /></AmountsAccess></PageAccess>} />
            <Route path="/contrats/nouveau" element={<PageAccess allowed={canAccessPage("contracts")}><AmountsAccess allowed={canViewAmounts}><ContratFormPage /></AmountsAccess></PageAccess>} />
            <Route path="/contrats/:id/edition" element={<PageAccess allowed={canAccessPage("contracts")}><AmountsAccess allowed={canViewAmounts}><ContratFormPage /></AmountsAccess></PageAccess>} />
            <Route path="/contrats/:id" element={<PageAccess allowed={canAccessPage("contracts")}><AmountsAccess allowed={canViewAmounts}><ContratDetailPage /></AmountsAccess></PageAccess>} />
            <Route path="/devis" element={<PageAccess allowed={canAccessPage("contracts")}><AmountsAccess allowed={canViewAmounts}><QuotesListPage /></AmountsAccess></PageAccess>} />
            <Route path="/devis/nouveau" element={<PageAccess allowed={canAccessPage("contracts")}><AmountsAccess allowed={canViewAmounts}><QuoteEditorPage /></AmountsAccess></PageAccess>} />
            <Route path="/devis/:id" element={<PageAccess allowed={canAccessPage("contracts")}><AmountsAccess allowed={canViewAmounts}><QuoteEditorPage /></AmountsAccess></PageAccess>} />
            <Route path="/factures" element={<PageAccess allowed={canAccessPage("invoices")}><AmountsAccess allowed={canViewAmounts}><FacturesListPage /></AmountsAccess></PageAccess>} />
            <Route path="/factures/test-superpdp" element={<PageAccess allowed={!!currentUser?.permissions.isOwner}><AmountsAccess allowed={canViewAmounts}><SandboxWorkshopPage /></AmountsAccess></PageAccess>} />
            <Route path="/factures/nouvelle" element={<PageAccess allowed={canAccessPage("invoices")}><AmountsAccess allowed={canViewAmounts}><FactureFormPage /></AmountsAccess></PageAccess>} />
            <Route path="/factures/:id/edition" element={<PageAccess allowed={canAccessPage("invoices")}><AmountsAccess allowed={canViewAmounts}><FactureFormPage /></AmountsAccess></PageAccess>} />
            <Route path="/factures/:id" element={<PageAccess allowed={canAccessPage("invoices")}><AmountsAccess allowed={canViewAmounts}><FactureDetailPage /></AmountsAccess></PageAccess>} />
            <Route path="/reservations/mobile" element={<PageAccess allowed={canAccessPage("reservations")}><MobileReservationEditorPage smsEnabled={moduleEnabled("sms")} interventionsEnabled={moduleEnabled("worker_planning")} /></PageAccess>} />
            <Route path="/reservations" element={<PageAccess allowed={canAccessPage("reservations")}><ReservationsView reportsEnabled={canAccessReports} /></PageAccess>} />
            <Route path="/calendrier" element={<PageAccess allowed={canAccessPage("calendar")}><CalendrierPage smsEnabled={moduleEnabled("sms")} interventionsEnabled={moduleEnabled("worker_planning")} /></PageAccess>} />
            <Route path="/multicalendrier" element={<PageAccess allowed={canAccessCalendars}><MultiCalendarPage smsEnabled={moduleEnabled("sms")} interventionsEnabled={moduleEnabled("worker_planning")} /></PageAccess>} />
            <Route path="/menages" element={<PageAccess allowed={canAccessPlannings}><CleaningPage /></PageAccess>} />
            <Route path="/taches" element={legacyTasksPath ? (
              <Navigate to={{ pathname: legacyTasksPath, search: tasksSearch.toString(), hash: location.hash }} replace />
            ) : <PageAccess allowed={canAccessPlannings}><TasksPage canManage={canManagePlannings} /></PageAccess>} />
            <Route path="/plannings" element={<PageAccess allowed={canAccessPlannings}><PlanningPage canManage={canManagePlannings} /></PageAccess>} />
            <Route path="/plannings/partages" element={<PageAccess allowed={canManagePlannings}><SharedPlanningsPage /></PageAccess>} />
            <Route path="/plannings/imprimer" element={<PageAccess allowed={canManagePlannings}><OperationsPrintPage /></PageAccess>} />
            <Route path="/planning-relais" element={<Navigate to={{ pathname: "/plannings", search: location.search, hash: location.hash }} replace />} />
            <Route path="/menages/partages" element={<Navigate to={{ pathname: "/plannings/imprimer", search: location.search, hash: location.hash }} replace />} />
            <Route path="/statistiques" element={<PageAccess allowed={canAccessPage("statistics")}><AmountsAccess allowed={canViewAmounts}><StatisticsPage /></AmountsAccess></PageAccess>} />
            <Route path="/rapports/*" element={<PageAccess allowed={canAccessPage("statistics") && moduleEnabled("finances")}><AmountsAccess allowed={canViewAmounts}><ReportsPage /></AmountsAccess></PageAccess>} />
            <Route path="/frais-personnels" element={<PageAccess allowed={canAccessPage("personal_expenses")}><AmountsAccess allowed={canViewAmounts}><PersonalExpensesPage /></AmountsAccess></PageAccess>} />
            <Route path="/frais-professionnels" element={<PageAccess allowed={canAccessPage("professional_expenses")}><AmountsAccess allowed={canViewAmounts}><ProfessionalExpensesPage /></AmountsAccess></PageAccess>} />
            <Route path="/factures-achat" element={<PageAccess allowed={canAccessPage("professional_expenses")}><AmountsAccess allowed={canViewAmounts}><PurchaseInvoicesPage /></AmountsAccess></PageAccess>} />
            <Route path="/tarifs" element={<PageAccess allowed={canAccessPage("rates")}><AmountsAccess allowed={canViewAmounts}><SeasonRatesPage /></AmountsAccess></PageAccess>} />
            <Route path="/interventions" element={<PageAccess allowed={canAccessPage("settings")}><AmountsAccess allowed={canViewAmounts}><IntervenantsPage currentUser={currentUser} /></AmountsAccess></PageAccess>} />
            <Route path="/journaux" element={<PageAccess allowed={canAccessJournals}><JournalsPage access={journalAccess} canOpenCalendar={canAccessCalendars} canOpenReservations={canAccessPage("reservations") && moduleEnabled("reservations")} /></PageAccess>} />
            <Route path="/parametres/nuitees" element={<Navigate to="/rapports" replace />} />
            <Route path="/parametres/intervenants" element={<Navigate to="/interventions" replace />} />
            <Route path="/parametres/equipe" element={<Navigate to="/parametres/utilisateurs" replace />} />
            <Route path="/parametres" element={<Navigate to="/parametres/organisation" replace />} />
            <Route path="/parametres/apparence" element={<Navigate to="/compte/apparence" replace />} />
            <Route path="/compte/apparence" element={<div className="settings-page"><div className="settings-content"><AppearanceSettings /></div></div>} />
            <Route path="/parametres/widgets" element={<PageAccess allowed={canAccessPage("today")}><SettingsPage currentUser={currentUser} onAuthSessionUpdated={(session) => { setCurrentAuthUser(session.user); setAuthSession(session); }} /></PageAccess>} />
            <Route path={lodgingSettingsPath} element={<PageAccess allowed={canAccessPage("gites")}><AmountsAccess allowed={canViewAmounts}><GitesPage /></AmountsAccess></PageAccess>} />
            <Route path="/parametres/canaux-reservation" element={<PageAccess allowed={canAccessPage("settings")}><SettingsShell><BookingChannelSettings icalEnabled={moduleEnabled("ical") && (!isAuthRequired || currentUser?.permissions.isOwner === true)} /></SettingsShell></PageAccess>} />
            {(["organisation", "entreprises", "documents", "canaux", "connexions", "equipe-acces", "donnees", "systeme"] as const).map((section) => (
              <Route key={section} path={`/parametres/${section}`} element={<PageAccess allowed={canAccessPage("settings")}><ProductSettingsPage /></PageAccess>} />
            ))}
            <Route path="/parametres/telegram" element={<Navigate to={notificationChannelsPath} replace />} />
            <Route path="/parametres/notifications" element={<PageAccess allowed={canAccessPage("settings")}><NotificationSettings currentUser={currentUser} /></PageAccess>} />
            <Route path="/parametres/*" element={<PageAccess allowed={canAccessPage("settings")}><SettingsPage currentUser={currentUser} onAuthSessionUpdated={(session) => { setCurrentAuthUser(session.user); setAuthSession(session); }} /></PageAccess>} />
            <Route path="/parametres/abonnement" element={<PageAccess allowed={canAccessSettings}><SettingsShell><BillingPage /></SettingsShell></PageAccess>} />
            <Route path="/abonnement" element={<Navigate to={{ pathname: "/parametres/abonnement", search: location.search, hash: location.hash }} replace />} />
            <Route path="/administration/facturation" element={<Navigate to="/admin" replace />} />
          </Routes>
        </Suspense>
      </main>
      {reservationDialog && (
        <Suspense fallback={<div className="card" role="status">Chargement de la réservation…</div>}>
          <DesktopReservationDialog
            key={`${reservationDialog.reservationId}:${reservationDialog.view}`}
            initialReservationId={reservationDialog.reservationId}
            initialView={reservationDialog.view}
            smsEnabled={moduleEnabled("sms")}
            interventionsEnabled={moduleEnabled("worker_planning")}
            onClose={closeReservationDialog}
            onSaved={notifyReservationsChanged}
            onDeleted={() => {
              notifyReservationsChanged();
              void loadRecentImportedReservationsCount();
              closeReservationDialog();
            }}
          />
        </Suspense>
      )}
      {appNotice ? (
        <div
          className={`app-sync-notice app-sync-notice--${appNotice.tone}`}
          role={appNotice.role ?? (appNotice.tone === "error" ? "alert" : "status")}
          aria-live={(appNotice.role ?? (appNotice.tone === "error" ? "alert" : "status")) === "alert" ? "assertive" : "polite"}
        >
          <span className="app-sync-notice__label">{appNotice.label}</span>
          <span>{appNotice.message}</span>
        </div>
      ) : null}
    </div>
  );
};

export default App;

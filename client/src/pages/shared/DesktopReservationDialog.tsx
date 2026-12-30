import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  createAutomaticTouristTaxStay as createTouristTaxStay,
  getBookingSource,
  hasIcalToVerifyMarker,
  stripIcalToVerifyMarker,
  isReservationPaymentTracking,
  type ReservationPaymentTracking,
} from "@contrats/shared";
import { apiFetch, isApiError } from "../../utils/api";
import { announceAirbnbCalendarRefresh, type AirbnbCalendarRefreshCreateStatus } from "../../utils/airbnbCalendarRefresh";
import {
  canCurrentUserAccessPage,
  canCurrentUserViewAmounts,
  canCurrentUserWritePage,
} from "../../utils/auth";
import { formatDate, formatEuro } from "../../utils/format";
import { shiftCalendarDay } from "../../utils/multiCalendar";
import { computeReservationOptionsPreview } from "../../utils/reservationOptions";
import { getReservationPaymentSummary } from "../../utils/reservationPaymentSummary";
import type { ReservationDialogView } from "../../utils/reservationNavigation";
import { verifyIcalReservation } from "../../utils/reservationUpdates";
import { buildSchoolHolidayDateSet, formatUtcDateKey, parseIsoDateUtc, type SchoolHoliday } from "../../utils/schoolHolidays";
import { computeSeasonalReservationPrice, getGiteNightlyPriceSuggestions, hasSeasonalNightlyPrices } from "../../utils/seasonalReservationPricing";
import type { Gite, Reservation, ReservationContractDocument } from "../../utils/types";
import ReservationContractsSection from "./ReservationContractsSection";
import HelpPopover from "./HelpPopover";
import ReservationInvoiceSplitDrawer from "./ReservationInvoiceSplitDrawer";
import ReservationDetailsDrawer from "./ReservationDetailsDrawer";
import ReservationConfirmationSms from "./ReservationConfirmationSms";
import ReservationOptionsEditor from "./ReservationOptionsEditor";
import ReservationInterventions from "./ReservationInterventions";
import ReservationStayFields, { type DateField, type SummaryField } from "./ReservationStayFields";
import ReservationPaymentLinkDialog from "./ReservationPaymentLinkDialog";
import ReservationPaymentsEditor from "./ReservationPaymentsEditor";
import { ReservationPaymentDetails } from "./ReservationPaymentSummary";
import {
  buildReservationEditPayload,
  createReservationDraft,
  createReservationEditDraft,
  recalculateReservationEditPrice,
  reservationEditFees,
  reservationEditNights,
  type ReservationCreation,
  type ReservationEditDraft,
} from "./reservationEditDraft";
import "./reservationDialog.css";

type PendingAction =
  | { kind: "close" }
  | { kind: "select"; id: string }
  | { kind: "document"; href: string };
const tabs = [
  ["stay", "Séjour"],
  ["options", "Options"],
  ["payments", "Règlements"],
  ["interventions", "Interventions"],
  ["documents", "Documents"],
] as const;
type Tab = (typeof tabs)[number][0];

export type DesktopReservationSelection = {
  label: string;
  reservation: Pick<Reservation, "id" | "hote_nom" | "date_entree" | "date_sortie" | "nb_nuits"> &
    Partial<
      Pick<
        Reservation,
        "gite" | "placeholder" | "nb_adultes" | "nb_enfants_2_17" | "booking_source" | "source_paiement"
      >
    >;
};

type ReservationDialogProps = {
  smsEnabled?: boolean;
  interventionsEnabled?: boolean;
  onClose: () => void;
  onSaved?: (reservation: Reservation) => void;
  onDeleted?: (reservation: Reservation) => void;
} & (
  | { reservations?: DesktopReservationSelection[]; initialReservationId: string; initialView?: ReservationDialogView; creation?: never }
  | { creation: ReservationCreation; reservations?: never; initialReservationId?: never; initialView?: never }
);

type CreatedReservation = Reservation & { airbnb_calendar_refresh?: AirbnbCalendarRefreshCreateStatus };
const noHolidayDates: ReadonlySet<string> = new Set();

export default function DesktopReservationDialog({
  reservations, initialReservationId, initialView, creation,
  smsEnabled = false, interventionsEnabled = false, onClose, onSaved, onDeleted,
}: ReservationDialogProps) {
  const formId = useId();
  const navigate = useNavigate();
  const [requestedTab, setActiveTab] = useState<Tab>(initialView === "invoice-split" ? "documents" : initialView ?? "stay");
  const [datePicker, setDatePicker] = useState<DateField | null>(null);
  const datePopover = useRef<HTMLDivElement>(null);
  const fieldId = (field: SummaryField) => `${formId}-${field}`;
  const tabId = (tab: Tab) => `${formId}-tab-${tab}`;
  const panelId = (tab: Tab) => `${formId}-panel-${tab}`;
  const errorRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const pendingActionRef = useRef<HTMLParagraphElement>(null);
  const savingRef = useRef(false);
  const [selectedId, setSelectedId] = useState(initialReservationId);
  const [loaded, setLoaded] = useState<Reservation | null>(null);
  const [gites, setGites] = useState<Gite[]>([]);
  const [draftInput, setDraft] = useState<ReservationEditDraft | null>(null);
  const [initialDraft, setInitialDraft] = useState<ReservationEditDraft | null>(null);
  const [created, setCreated] = useState<Reservation | null>(null);
  const [manualPrice, setManualPrice] = useState(false);
  const [holidayQuote, setHolidayQuote] = useState<{ key: string; dates: ReadonlySet<string> }>();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [commissionBusy, setCommissionBusy] = useState(false);
  const [invoiceSplitBusy, setInvoiceSplitBusy] = useState(false);
  const [interventionsBusy, setInterventionsBusy] = useState(false);
  const [invoiceSplitOpen, setInvoiceSplitOpen] = useState(initialView === "invoice-split");
  const [documentsRefreshId, setDocumentsRefreshId] = useState<string>();
  const [documentsRefreshFailed, setDocumentsRefreshFailed] = useState(false);
  const [pricingOpenRequest, setPricingOpenRequest] = useState(0);
  const [paymentLinkOpen, setPaymentLinkOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const selected = reservations?.find((item) => item.reservation.id === selectedId) ?? reservations?.[0];
  const reservationId = created?.id ?? selected?.reservation.id ?? selectedId;
  const creating = Boolean(creation && !created);
  const reservation = loaded?.id === reservationId ? loaded : null;
  const snapshot = reservation ?? created ?? selected?.reservation;
  const gite = gites.find((item) => item.id === draftInput?.gite_id) ?? null;
  const quoteStart = creating && !manualPrice && hasSeasonalNightlyPrices(gite) ? draftInput?.date_entree : undefined;
  const quoteEnd = quoteStart ? draftInput?.date_sortie : undefined;
  const quoteKey = `${quoteStart}:${quoteEnd}`;
  const seasonalPrice = quoteStart && quoteEnd ? computeSeasonalReservationPrice({
    gite,
    date_entree: quoteStart,
    date_sortie: quoteEnd,
    schoolHolidayDates: holidayQuote?.key === quoteKey ? holidayQuote.dates : noHolidayDates,
  }) : null;
  const draft = creating && draftInput && !manualPrice
    ? seasonalPrice
      ? {
          ...draftInput,
          prix_par_nuit: seasonalPrice.prix_par_nuit,
          prix_total: seasonalPrice.prix_total,
          price_driver: seasonalPrice.is_mixed ? "total" as const : "nightly" as const,
        }
      : recalculateReservationEditPrice({ ...draftInput, prix_par_nuit: getGiteNightlyPriceSuggestions(gite)[0] ?? 0 })
    : draftInput;
  const loading = !draft || (!creating && !reservation);
  const busy = saving || deleting || verifying || paymentBusy || commissionBusy || invoiceSplitBusy || interventionsBusy;
  const dirty = JSON.stringify(draftInput) !== JSON.stringify(initialDraft);
  const showAmounts = canCurrentUserViewAmounts();
  const canOpenReservation = canCurrentUserAccessPage("reservations");
  const canLoadGites = canCurrentUserAccessPage("gites");
  const canWriteReservation = canCurrentUserWritePage("reservations");
  const canEdit = canWriteReservation && canLoadGites && showAmounts;
  const needsIcalVerification = hasIcalToVerifyMarker(reservation?.commentaire);
  const canSeeContracts = showAmounts && canCurrentUserAccessPage("contracts");
  const canWriteContracts = canSeeContracts && canCurrentUserWritePage("contracts");
  const canSeeInvoices = showAmounts && canCurrentUserAccessPage("invoices");
  const canSeeDocuments = canSeeContracts || canSeeInvoices;
  const canSeeInterventions = interventionsEnabled && !creating && canCurrentUserAccessPage("planning_relay");
  const visibleTabs = tabs.filter(([tab]) => {
    if (tab === "stay") return true;
    if (!canOpenReservation) return false;
    if (tab === "interventions") return canSeeInterventions;
    return tab === "documents" ? canSeeDocuments : showAmounts;
  });
  const activeTab = visibleTabs.some(([tab]) => tab === requestedTab) ? requestedTab : "stay";
  const payment = reservation && showAmounts ? getReservationPaymentSummary(reservation) : null;
  const canSharePayment = Boolean(
    canEdit && reservation?.gite_id && getBookingSource(reservation) === "Direct",
  );
  const contracts = canSeeContracts
    ? (reservation?.linked_documents?.contracts ??
      (reservation?.linked_contract ? [reservation.linked_contract] : []))
    : [];
  const invoices = canSeeInvoices
    ? (reservation?.linked_documents?.invoices ??
      (reservation?.linked_invoice ? [reservation.linked_invoice] : []))
    : [];

  useEffect(() => {
    if (!canOpenReservation) return;
    const controller = new AbortController();
    setLoaded(null);
    setDraft(null);
    setInitialDraft(null);
    setLoadError(null);
    setSaveError(null);
    void Promise.all([
      reservationId ? apiFetch<Reservation>(`/reservations/${encodeURIComponent(reservationId)}?documents=1`, {
        signal: controller.signal,
      }) : Promise.resolve(null),
      canLoadGites ? apiFetch<Gite[]>("/gites", { signal: controller.signal }) : Promise.resolve([]),
    ])
      .then(([details, availableGites]) => {
        if (controller.signal.aborted) return;
        const target = creation && !details && !creation.giteId
          ? availableGites[0] ?? null
          : availableGites.find((item) => item.id === (details?.gite_id ?? creation?.giteId)) ?? null;
        const next = details ? createReservationEditDraft(details, target)
          : creation && target ? createReservationDraft(creation, target) : null;
        if (!next) {
          setLoadError("Le gîte sélectionné est introuvable.");
          return;
        }
        setGites(availableGites);
        setLoaded(details);
        setDraft(next);
        setInitialDraft(next);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLoadError("Impossible de charger la réservation et ses tarifs.");
      });
    return () => controller.abort();
  }, [reservationId, creation, retry, canOpenReservation, canLoadGites]);

  useEffect(() => {
    if (activeTab !== "documents" || deleting || !canSeeDocuments || !reservationId || documentsRefreshId !== reservationId) return;
    const controller = new AbortController();
    setDocumentsRefreshFailed(false);
    void apiFetch<Reservation>(`/reservations/${encodeURIComponent(reservationId)}?documents=1`, { signal: controller.signal })
      .then(({ linked_contract, linked_documents }) => {
        if (controller.signal.aborted) return;
        setLoaded((current) => current?.id === reservationId ? { ...current, linked_contract, linked_documents } : current);
        setDocumentsRefreshId(undefined);
      })
      .catch(() => {
        if (!controller.signal.aborted) setDocumentsRefreshFailed(true);
      });
    return () => controller.abort();
  }, [activeTab, canSeeDocuments, deleting, documentsRefreshId, reservationId]);

  useEffect(() => {
    if (!quoteStart || !quoteEnd || quoteStart >= quoteEnd) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ from: quoteStart, to: quoteEnd, zone: "B" });
    void apiFetch<SchoolHoliday[]>(`/school-holidays?${query}`, { signal: controller.signal })
      .then((holidays) => {
        if (!controller.signal.aborted) setHolidayQuote({ key: quoteKey, dates: buildSchoolHolidayDateSet(holidays) });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [quoteStart, quoteEnd, quoteKey]);

  useEffect(() => {
    const pricingChanged = (event: Event) => {
      if (reservationId && (event as CustomEvent<{ reservationId: string }>).detail.reservationId === reservationId && !dirty) {
        setRetry((current) => current + 1);
      }
    };
    window.addEventListener("reservation:pricing-changed", pricingChanged);
    return () => window.removeEventListener("reservation:pricing-changed", pricingChanged);
  }, [reservationId, dirty]);

  useEffect(() => {
    if (saveError) errorRef.current?.focus();
  }, [saveError]);

  useEffect(() => {
    if (pendingAction) pendingActionRef.current?.focus();
  }, [pendingAction]);

  useEffect(() => {
    if (!dirty) return;
    const preventUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventUnload);
    return () => window.removeEventListener("beforeunload", preventUnload);
  }, [dirty]);

  useEffect(() => {
    if (!datePicker) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !datePopover.current?.contains(event.target))
        setDatePicker(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [datePicker]);

  const changeTab = (tab: Tab) => {
    setDatePicker(null);
    setActiveTab(tab);
    if (tab !== activeTab)
      document.getElementById(formId)?.closest(".reservation-details-drawer__body")?.scrollTo(0, 0);
  };

  const openPayments = () => {
    changeTab("payments");
    document.getElementById(tabId("payments"))?.focus();
  };

  const revealInvalidFields = () => {
    const invalid = document
      .getElementById(formId)
      ?.querySelector("input:invalid, select:invalid, textarea:invalid");
    if (!invalid) return;
    flushSync(() =>
      changeTab(invalid.closest("[role=tabpanel]")?.id === panelId("options") ? "options" : "stay"),
    );
    const disclosure = invalid.closest("details");
    if (disclosure) disclosure.open = true;
  };

  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>, tab: Tab) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = visibleTabs.findIndex(([id]) => id === tab);
    const offset = event.key === "ArrowLeft" ? -1 : 1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? visibleTabs.length - 1
          : (index + offset + visibleTabs.length) % visibleTabs.length;
    const [target] = visibleTabs[next];
    changeTab(target);
    document.getElementById(tabId(target))?.focus();
  };

  const editFromSummary = (field: SummaryField) => {
    if (!canEdit || loading || busy) return;
    flushSync(() => changeTab("stay"));
    const control = document.getElementById(fieldId(field));
    if (control instanceof HTMLButtonElement) {
      control.click();
      return;
    }
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) return;
    control.focus();
    if (field === "date_entree" || field === "date_sortie") {
      setDatePicker(field);
    } else if (control instanceof HTMLSelectElement) {
      try {
        control.showPicker?.();
      } catch {
        /* The focused select remains available from the keyboard. */
      }
    } else {
      control.select();
    }
  };

  const summaryField = (field: SummaryField, label: string, value: string) => (
    <div className="reservation-dialog__summary-item" data-field={field}>
      {canEdit && !loading ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => editFromSummary(field)}
          aria-label={`Modifier · ${label} · ${value}`}
        >
          <small>{label}</small>
          <strong>{value}</strong>
        </button>
      ) : (
        <span>
          <small>{label}</small>
          <strong>{value}</strong>
        </span>
      )}
    </div>
  );

  const performAction = (action: PendingAction) => {
    setPendingAction(null);
    if (action.kind === "close") onClose();
    else if (action.kind === "document") navigate(action.href);
    else if (action.kind === "select") {
      changeTab("stay");
      setPricingOpenRequest(0);
      setInvoiceSplitOpen(false);
      setNotice("");
      setDraft(null);
      setInitialDraft(null);
      setSelectedId(action.id);
    }
  };
  const requestAction = (action: PendingAction) => {
    if (busy || savingRef.current) return;
    if (dirty) setPendingAction(action);
    else performAction(action);
  };

  const updatePaymentTracking = (payment_tracking: ReservationPaymentTracking) => {
    setLoaded((current) => current ? { ...current, payment_tracking } : current);
    if (canSeeContracts) setDocumentsRefreshId(reservationId);
  };

  const update = (patch: Partial<ReservationEditDraft>) => {
    if (patch.prix_par_nuit !== undefined || patch.prix_total !== undefined) setManualPrice(true);
    setDraft((current) => {
      if (!current) return current;
      let next = { ...current, ...patch };
      if (patch.prix_par_nuit !== undefined) next.price_driver = "nightly";
      if (patch.prix_total !== undefined) next.price_driver = "total";
      if (creating && patch.date_entree && patch.date_entree >= next.date_sortie) {
        const entry = parseIsoDateUtc(patch.date_entree);
        if (entry) next.date_sortie = formatUtcDateKey(shiftCalendarDay(entry, 1));
      }
      if (patch.date_entree !== undefined || patch.date_sortie !== undefined) next.feesChanged = true;
      if (patch.gite_id !== undefined && patch.gite_id !== current.gite_id) {
        const target = gites.find((item) => item.id === patch.gite_id);
        next.options = {
          ...next.options,
          tourist_tax: target?.taxe_sejour_config
            ? createTouristTaxStay(target.taxe_sejour_config)
            : undefined,
        };
        next.feesChanged = true;
      }
      if (
        patch.prix_par_nuit !== undefined ||
        patch.prix_total !== undefined ||
        patch.date_entree !== undefined ||
        patch.date_sortie !== undefined
      ) {
        next = recalculateReservationEditPrice(next);
      }
      return next;
    });
    setSaveError(null);
    setNotice("");
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || (!creating && !reservation) || !canEdit || busy || savingRef.current) return;
    setSaveError(null);
    setNotice("");
    try {
      const payload = buildReservationEditPayload(draft, reservation, gite);
      savingRef.current = true;
      setSaving(true);
      if (creating) {
        const { airbnb_calendar_refresh, ...saved } = await apiFetch<CreatedReservation>("/reservations", {
          method: "POST",
          json: payload,
        });
        setCreated(saved);
        setDraft(null);
        setInitialDraft(null);
        setNotice("Réservation créée.");
        void announceAirbnbCalendarRefresh(airbnb_calendar_refresh);
        onSaved?.(saved);
        if (pendingAction) performAction(pendingAction);
        return;
      }
      if (!reservation) return;
      const updated = await apiFetch<Reservation>(
        `/reservations/${encodeURIComponent(reservation.id)}?documents=1`,
        { method: "PUT", json: payload },
      );
      const next = createReservationEditDraft(
        updated,
        gites.find((item) => item.id === updated.gite_id) ?? null,
      );
      setLoaded(updated);
      setDraft(next);
      setInitialDraft(next);
      setNotice("Réservation enregistrée.");
      onSaved?.(updated);
      if (pendingAction) performAction(pendingAction);
    } catch (error) {
      const conflicts =
        isApiError(error) && "conflicts" in error.payload && Array.isArray(error.payload.conflicts)
          ? error.payload.conflicts
              .map((conflict: { label?: string }) => conflict.label)
              .filter(Boolean)
              .join(" · ")
          : "";
      changeTab("stay");
      setSaveError(
        [error instanceof Error ? error.message : "Impossible d’enregistrer la réservation.", conflicts]
          .filter(Boolean)
          .join(" "),
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const markAsVerified = async () => {
    if (!reservation || !needsIcalVerification || !canWriteReservation || busy || savingRef.current) return;
    savingRef.current = true;
    setVerifying(true);
    setSaveError(null);
    setNotice("");
    try {
      const { commentaire } = await verifyIcalReservation(reservation.id);
      setLoaded((current) => current?.id === reservation.id ? { ...current, commentaire } : current);
      const note = stripIcalToVerifyMarker(commentaire);
      setDraft((current) => current && current.commentaire === initialDraft?.commentaire ? { ...current, commentaire: note } : current);
      setInitialDraft((current) => current ? { ...current, commentaire: note } : current);
      setNotice("Réservation marquée comme vérifiée.");
      window.requestAnimationFrame(() => noticeRef.current?.focus({ preventScroll: true }));
      onSaved?.({ ...reservation, commentaire });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Impossible de marquer la réservation comme vérifiée.");
    } finally {
      savingRef.current = false;
      setVerifying(false);
    }
  };

  const deleteReservation = async () => {
    if (!reservation || !onDeleted || !canEdit || busy || savingRef.current) return;
    if (!window.confirm(`Supprimer la réservation de ${reservation.hote_nom.trim() || "cet hôte"} ?`)) return;
    savingRef.current = true;
    setDeleting(true);
    setSaveError(null);
    try {
      await apiFetch(`/reservations/${encodeURIComponent(reservation.id)}`, { method: "DELETE" });
      onDeleted(reservation);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Impossible de supprimer la réservation.");
    } finally {
      savingRef.current = false;
      setDeleting(false);
    }
  };

  const deleteContract = async (contract: ReservationContractDocument) => {
    if (!reservation || !canWriteContracts || busy || savingRef.current) return;
    if (!window.confirm(`Supprimer le contrat ${contract.numero_contrat} ?`)) return;
    savingRef.current = true;
    setDeleting(true);
    setSaveError(null);
    setNotice("");
    try {
      await apiFetch(`/contracts/${encodeURIComponent(contract.id)}`, { method: "DELETE" });
      setLoaded((current) => current?.id === reservation.id ? {
        ...current,
        linked_contract: current.linked_contract?.id === contract.id ? null : current.linked_contract,
        linked_documents: current.linked_documents && {
          ...current.linked_documents,
          contracts: current.linked_documents.contracts.filter((item) => item.id !== contract.id),
        },
      } : current);
      setNotice("Contrat supprimé.");
      try {
        const updated = await apiFetch<Reservation>(`/reservations/${encodeURIComponent(reservation.id)}?documents=1`);
        setLoaded(updated);
        setDocumentsRefreshId(undefined);
        onSaved?.(updated);
      } catch {
        setDocumentsRefreshId(reservation.id);
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Impossible de supprimer le contrat.");
    } finally {
      savingRef.current = false;
      setDeleting(false);
    }
  };

  return (
    <>
      <ReservationDetailsDrawer
        open
        className="desktop-reservation-dialog"
        variant="dialog"
        title={creating ? "Nouvelle réservation" : "Réservation"}
        eyebrow=""
        headerDetails={
          <div className="reservation-dialog__summary" aria-label="Résumé du séjour">
            {summaryField(
              "hote_nom",
              "Voyageur",
              (draft?.hote_nom ?? snapshot?.hote_nom) || "Non renseigné",
            )}
            {summaryField(
              "gite_id",
              "Gîte",
              gite?.nom ?? snapshot?.gite?.nom ?? snapshot?.placeholder?.label ?? creation?.giteName ?? "Non renseigné",
            )}
            {summaryField(
              "date_entree",
              "Arrivée",
              formatDate(draft?.date_entree ?? snapshot?.date_entree ?? creation?.entry ?? ""),
            )}
            {summaryField(
              "date_sortie",
              "Départ",
              formatDate(draft?.date_sortie ?? snapshot?.date_sortie ?? creation?.exit ?? ""),
            )}
            {summaryField(
              "nb_adultes",
              "Adultes",
              String(draft?.nb_adultes ?? snapshot?.nb_adultes ?? 0),
            )}
            {summaryField(
              "nb_enfants_2_17",
              "Enfants",
              String(draft?.nb_enfants_2_17 ?? snapshot?.nb_enfants_2_17 ?? 0),
            )}
            {summaryField(
              "booking_source",
              "Provenance",
              draft?.booking_source ?? (snapshot ? getBookingSource(snapshot) : "Direct"),
            )}
            {showAmounts && (draft || reservation)
              ? summaryField(
                  "prix_total",
                  "Hébergement",
                  formatEuro(draft?.prix_total ?? reservation?.prix_total ?? 0),
                )
              : null}
            {payment ? (
              <div className="reservation-dialog__summary-item reservation-dialog__summary-item--balance">
                <button
                  type="button"
                  disabled={busy}
                  onClick={openPayments}
                >
                  <small>{payment.review ? "Règlements à vérifier" : "Reste à payer"}</small>
                  <strong>
                    {payment.remaining === null ? "Non renseigné" : formatEuro(payment.remaining)}
                  </strong>
                </button>
              </div>
            ) : null}
          </div>
        }
        navigation={
          <>
            <div className="reservation-dialog__tabs" role="tablist" aria-label="Fiche de réservation">
              {visibleTabs.map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  id={tabId(tab)}
                  role="tab"
                  aria-selected={activeTab === tab}
                  aria-controls={panelId(tab)}
                  tabIndex={activeTab === tab ? 0 : -1}
                  disabled={busy && activeTab !== tab}
                  onClick={() => changeTab(tab)}
                  onKeyDown={(event) => {
                    if (!busy) handleTabKey(event, tab);
                  }}
                >
                  {label}
                  {tab === "documents" && contracts.length + invoices.length > 0 ? (
                    <span className="reservation-dialog__count">{contracts.length + invoices.length}</span>
                  ) : null}
                </button>
              ))}
            </div>
            {pendingAction && (
              <div className="reservation-dialog__pending" role="alert">
                <p ref={pendingActionRef} tabIndex={-1}>Des modifications ne sont pas enregistrées.</p>
                <div>
                  <button type="submit" form={formId} disabled={busy} onClick={revealInvalidFields}>
                    Enregistrer et continuer
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => performAction(pendingAction)}
                  >
                    Abandonner les modifications
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      setPendingAction(null);
                      document.getElementById(tabId(activeTab))?.focus();
                    }}
                  >
                    Continuer l’édition
                  </button>
                </div>
              </div>
            )}
          </>
        }
        busy={busy}
        onClose={() => requestAction({ kind: "close" })}
        footer={
          !pendingAction && (
            <div className="reservation-dialog__footer">
              <div>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => requestAction({ kind: "close" })}
                >
                  {creating ? "Annuler" : "Fermer"}
                </button>
              </div>
              {canEdit && (activeTab !== "interventions" || dirty) ? (
                <button
                  type="submit"
                  form={formId}
                  disabled={busy || loading || (!creating && !dirty)}
                  onClick={revealInvalidFields}
                >
                  {saving ? "Enregistrement…" : creating ? "Créer la réservation" : "Enregistrer"}
                </button>
              ) : null}
              <p ref={noticeRef} tabIndex={-1} role="status">{notice || (dirty ? "Modifications non enregistrées." : "")}</p>
            </div>
          )
        }
      >
        {reservations && reservations.length > 1 ? (
          <div
            className="reservation-dialog__choices"
            role="group"
            aria-label="Réservations de la rotation"
          >
            {reservations.map((item) => (
              <button
                type="button"
                key={item.reservation.id}
                aria-pressed={item.reservation.id === selectedId}
                disabled={busy}
                onClick={() => {
                  if (item.reservation.id !== selectedId)
                    requestAction({ kind: "select", id: item.reservation.id });
                }}
              >
                {item.label} · {item.reservation.hote_nom}
              </button>
            ))}
          </div>
        ) : null}
        {!canOpenReservation ? (
          <div role="tabpanel" id={panelId("stay")} aria-labelledby={tabId("stay")}>
            <p>Les détails du séjour sont réservés aux personnes qui ont accès aux réservations.</p>
          </div>
        ) : loadError ? (
          <div role="alert">
            {loadError}{" "}
            <button
              type="button"
              className="secondary"
              onClick={() => setRetry((current) => current + 1)}
            >
              Réessayer
            </button>
          </div>
        ) : loading ? (
          <p role="status">Chargement de la réservation…</p>
        ) : (
          <>
            {saveError ? (
              <div ref={errorRef} role="alert" tabIndex={-1} className="reservation-dialog__error">
                {saveError}
              </div>
            ) : null}
            <form
              id={formId}
              onSubmit={(event) => void save(event)}
              aria-label="Édition de la réservation"
            >
              <div
                className="reservation-dialog__panel"
                role="tabpanel"
                id={panelId("stay")}
                aria-labelledby={tabId("stay")}
                hidden={activeTab !== "stay"}
              >
                {needsIcalVerification && (
                  <section className="reservation-dialog__section">
                    <h3>
                      À vérifier
                      <HelpPopover label="Vérification iCal">
                        Après avoir contrôlé les informations du séjour importé par iCal, marquez-le comme vérifié.
                      </HelpPopover>
                    </h3>
                    {canWriteReservation && (
                      <div>
                        <button type="button" className="secondary" disabled={busy} onClick={() => void markAsVerified()}>
                          {verifying ? "Vérification…" : "Marquer comme vérifiée"}
                        </button>
                      </div>
                    )}
                  </section>
                )}
                <ReservationStayFields
                  reservation={reservation}
                  draft={draft}
                  gite={gite}
                  gites={gites}
                  showAmounts={showAmounts}
                  disabled={busy || !canEdit}
                  fieldId={fieldId}
                  update={update}
                  datePicker={datePicker}
                  datePopover={datePopover}
                  onCloseDatePicker={() => setDatePicker(null)}
                  onOpenOptions={() => {
                    if (busy) return;
                    changeTab("options");
                    document.getElementById(tabId("options"))?.focus();
                  }}
                  payment={payment}
                  onOpenPayments={busy ? undefined : openPayments}
                  commissionActions={{
                    onBusyChange: setCommissionBusy,
                    onTrackingUpdated: updatePaymentTracking,
                    onOpenPayments: () => {
                      if (busy) return;
                      openPayments();
                      setPricingOpenRequest((current) => current + 1);
                    },
                  }}
                />
                {showAmounts && reservation && (reservation.energy_live_cost_eur || reservation.energy_cost_eur) ? (
                  <section className="reservation-dialog__section">
                    <h3>Consommation d’énergie</h3>
                    <p>{formatEuro(reservation.energy_live_cost_eur || reservation.energy_cost_eur)}</p>
                  </section>
                ) : null}
                {smsEnabled && showAmounts && gite && (
                  <ReservationConfirmationSms key={reservation?.id ?? "new"} draft={draft} reservation={reservation} gite={gite} disabled={busy} />
                )}
                {onDeleted && canEdit && reservation && (
                  <div className="reservation-dialog__delete">
                    <button className="warning" type="button" disabled={busy} onClick={() => void deleteReservation()}>
                      {deleting ? "Suppression…" : "Supprimer la réservation"}
                    </button>
                  </div>
                )}
              </div>
              {showAmounts ? (
                <div
                  className="reservation-dialog__panel"
                  role="tabpanel"
                  id={panelId("options")}
                  aria-labelledby={tabId("options")}
                  hidden={activeTab !== "options"}
                >
                  <section className="reservation-dialog__section">
                    <ReservationOptionsEditor
                      layout="table"
                      editable={canEdit && !busy}
                      options={draft.options}
                      gite={gite}
                      guestCount={draft.nb_adultes}
                      preview={computeReservationOptionsPreview(draft.options, {
                        nights: reservationEditNights(draft),
                        gite,
                      })}
                      onChange={(options) => update({ options, feesChanged: true })}
                      fees={{
                        label: draft.additionalFeesLabel,
                        amount: draft.additionalFeesAmount,
                        total: reservationEditFees(draft, reservation, gite).amount,
                        onChange: ({ label, amount }) =>
                          update({
                            ...(label !== undefined ? { additionalFeesLabel: label } : {}),
                            ...(amount !== undefined ? { additionalFeesAmount: amount } : {}),
                            feesChanged: true,
                          }),
                      }}
                    />
                  </section>
                </div>
              ) : null}
            </form>
            {showAmounts ? (
              <div
                className="reservation-dialog__panel"
                role="tabpanel"
                id={panelId("payments")}
                aria-labelledby={tabId("payments")}
                hidden={activeTab !== "payments"}
              >
                <section className="reservation-dialog__section" aria-label="Règlements">
                  {!reservation ? (
                    <p>Créez la réservation pour enregistrer ses règlements.</p>
                  ) : dirty ? (
                    <p role="status">
                      Enregistrez le séjour pour actualiser le montant à régler et gérer ses règlements.
                    </p>
                  ) : (
                    <fieldset className="reservation-dialog__fieldset" disabled={saving}>
                      {isReservationPaymentTracking(reservation.payment_tracking) ? (
                        <ReservationPaymentsEditor
                          key={reservation.id}
                          reservation={reservation}
                          tracking={reservation.payment_tracking}
                          pricingOpenRequest={pricingOpenRequest}
                          showOrigin={false}
                          onBusyChange={setPaymentBusy}
                          onUpdated={updatePaymentTracking}
                        />
                      ) : (
                        <ReservationPaymentDetails
                          reservation={reservation}
                          detailsId={`${formId}-payment`}
                          onChangeSource={canEdit ? () => {
                            flushSync(() => changeTab("stay"));
                            document.getElementById(fieldId("booking_source"))?.focus();
                          } : undefined}
                        />
                      )}
                      {canSharePayment ? (
                        <div>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => setPaymentLinkOpen(true)}
                          >
                            Lien de paiement
                          </button>
                        </div>
                      ) : null}
                    </fieldset>
                  )}
                </section>
              </div>
            ) : null}
            {canSeeInterventions && reservation && (
              <div
                className="reservation-dialog__panel"
                role="tabpanel"
                id={panelId("interventions")}
                aria-labelledby={tabId("interventions")}
                hidden={activeTab !== "interventions"}
              >
                <ReservationInterventions
                  key={reservation.id}
                  reservationId={reservation.id}
                  defaultDate={reservation.date_sortie.slice(0, 10)}
                  active={activeTab === "interventions"}
                  canWrite={canWriteReservation && canCurrentUserWritePage("planning_relay")}
                  disabled={busy}
                  onBusyChange={setInterventionsBusy}
                />
              </div>
            )}
            {canSeeDocuments ? (
              <div
                className="reservation-dialog__panel"
                role="tabpanel"
                id={panelId("documents")}
                aria-labelledby={tabId("documents")}
                hidden={activeTab !== "documents"}
              >
                {!reservation ? <section className="reservation-dialog__section">
                  <p>Créez la réservation pour y associer un contrat ou une facture.</p>
                </section> : (
                  <>
                    {documentsRefreshId === reservation.id && documentsRefreshFailed && (
                      <p role="status" className="note">Impossible d’actualiser le suivi des contrats.</p>
                    )}
                    {canSeeContracts && (
                      <ReservationContractsSection
                        contracts={contracts}
                        createHref={reservation.gite_id ? `/contrats/nouveau?fromReservationId=${encodeURIComponent(reservation.id)}` : undefined}
                        canWrite={canWriteContracts}
                        canCreateInvoice={canSeeInvoices && canCurrentUserWritePage("invoices")}
                        busy={busy}
                        onNavigate={(href) => requestAction({ kind: "document", href })}
                        onDelete={(contract) => void deleteContract(contract)}
                      />
                    )}
                    {canSeeInvoices && <section className="reservation-dialog__section">
                      <h3>Factures</h3>
                      {reservation.gite_id && (
                        <div>
                          <button
                            type="button"
                            className="secondary"
                            aria-expanded={invoiceSplitOpen}
                            aria-controls={`${formId}-invoice-split`}
                            disabled={busy}
                            onClick={() => setInvoiceSplitOpen((current) => !current)}
                          >
                            {invoiceSplitOpen ? "Masquer la répartition" : "Répartir la facturation"}
                          </button>
                        </div>
                      )}
                      {invoiceSplitOpen ? (
                        <div id={`${formId}-invoice-split`} role="region" aria-label="Répartition de la facturation">
                          {!reservation.gite_id ? (
                            <p>Attribuez un hébergement au séjour pour répartir sa facturation.</p>
                          ) : dirty ? (
                            <p role="status">Enregistrez le séjour pour actualiser les montants à répartir.</p>
                          ) : (
                            <ReservationInvoiceSplitDrawer
                              key={reservation.id}
                              reservation={reservation}
                              onBusyChange={setInvoiceSplitBusy}
                              onSaved={() => setDocumentsRefreshId(reservation.id)}
                              onNavigate={(href) => requestAction({ kind: "document", href })}
                            />
                          )}
                        </div>
                      ) : invoices.length ? (
                        <ul className="reservation-dialog__invoices" role="list" aria-label="Factures liées">
                          {invoices.map(({ id, numero_facture }) => (
                            <li key={id}>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  requestAction({
                                    kind: "document",
                                    href: `/factures/${encodeURIComponent(id)}`,
                                  })
                                }
                              >
                                {numero_facture}
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>Aucun document lié.</p>
                      )}
                      {!invoiceSplitOpen && !invoices.length && canCurrentUserWritePage("invoices") && reservation.gite_id ? (
                        <div>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() =>
                              requestAction({
                                kind: "document",
                                href: `/factures/nouvelle?fromReservationId=${encodeURIComponent(reservation.id)}`,
                              })
                            }
                          >
                            Créer une facture
                          </button>
                        </div>
                      ) : null}
                    </section>}
                  </>
                )}
              </div>
            ) : null}
          </>
        )}
      </ReservationDetailsDrawer>
      {paymentLinkOpen && reservation ? (
        <ReservationPaymentLinkDialog
          reservation={reservation}
          onClose={() => setPaymentLinkOpen(false)}
        />
      ) : null}
    </>
  );
}

import HelpPopover from "./shared/HelpPopover";
import helpDocumentation from "./shared/helpDocumentation";
import { cleaningBillingPatch, getCleaningBillingMode } from "@contrats/shared";
import { quoteCents, quoteDiscountCents, quoteNights, type QuoteStay } from "@contrats/shared";
import CleaningBillingControl from "./shared/CleaningBillingControl";
import { createAutomaticTouristTaxStay as createTouristTaxStay } from "@contrats/shared";
import TouristTaxStayEditor from "./shared/TouristTaxStayEditor";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { apiFetch, isAbortError } from "../utils/api";
import type { BookingRequest, Contrat, ContratOptions, Reservation } from "../utils/types";
import { formatEuro } from "../utils/format";
import {
  addDays,
  clampDocumentAdults,
  clampDocumentChildren,
  defaultOptions,
  extractValidationFieldErrors,
  formatDateInput,
  getDocumentAdultsMax,
  getDocumentChildrenConfiguredMax,
  getDocumentChildrenMax,
  mergeOptions,
  nextDayFromInput,
  nightsBetweenInputs,
  toDateInputValue,
} from "./shared/rentalForm";
import DocumentPreviewFrame from "./shared/DocumentPreviewFrame";
import { buildReservationDocumentPrefill, isDocumentDateRangeValid, useDocumentGites } from "./shared/documentFormShared";
import { useDocumentFieldErrors } from "./shared/useDocumentFieldErrors";
import { type RuleOptionKey, type ServiceOptionKey, useRentalFormPricing } from "./shared/rentalFormPricing";
import { useHtmlPreview } from "./shared/useHtmlPreview";
import { useDocumentSubmit } from "./shared/useDocumentSubmit";

type ContractFieldKey =
  | "gite_id"
  | "locataire_nom"
  | "locataire_adresse"
  | "locataire_tel"
  | "locataire_email"
  | "nb_adultes"
  | "nb_enfants_2_17"
  | "date_debut"
  | "heure_arrivee"
  | "date_fin"
  | "heure_depart"
  | "prix_par_nuit"
  | "remise_montant"
  | "arrhes_montant"
  | "arrhes_date_limite"
  | "date_paiement_arrhes"
  | "caution_montant"
  | "cheque_menage_montant"
  | "statut_paiement_arrhes"
  | "mode_paiement_arrhes";

type FieldErrors = Partial<Record<ContractFieldKey, string>>;

const contractFieldKeys: ContractFieldKey[] = [
  "gite_id",
  "locataire_nom",
  "locataire_adresse",
  "locataire_tel",
  "locataire_email",
  "nb_adultes",
  "nb_enfants_2_17",
  "date_debut",
  "heure_arrivee",
  "date_fin",
  "heure_depart",
  "prix_par_nuit",
  "remise_montant",
  "arrhes_montant",
  "arrhes_date_limite",
  "date_paiement_arrhes",
  "caution_montant",
  "cheque_menage_montant",
  "statut_paiement_arrhes",
  "mode_paiement_arrhes",
];

const contractFieldKeySet = new Set<ContractFieldKey>(contractFieldKeys);

const getValidationFieldErrors = (error: unknown): FieldErrors =>
  extractValidationFieldErrors(error, contractFieldKeySet, "date_fin");

const todayInputValue = () => formatDateInput(new Date());

const ContratFormPage = () => {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isEdit = Boolean(id);
  const fromBookingRequestId = isEdit ? "" : (searchParams.get("fromBookingRequestId") ?? "").trim();
  const fromReservationId = fromBookingRequestId ? "" : (searchParams.get("fromReservationId") ?? "").trim();
  const fromQuoteId = isEdit || fromBookingRequestId || fromReservationId ? "" : (searchParams.get("fromQuoteId") ?? "").trim();
  const fromQuoteStayId = fromQuoteId ? (searchParams.get("stayId") ?? "").trim() : "";
  const [giteId, setGiteId] = useState("");
  const [locataireNom, setLocataireNom] = useState("");
  const [locataireAdresse, setLocataireAdresse] = useState("");
  const [locataireTel, setLocataireTel] = useState("");
  const [locataireEmail, setLocataireEmail] = useState("");
  const [nbAdultes, setNbAdultes] = useState(1);
  const [nbEnfants, setNbEnfants] = useState(0);
  const [dateDebut, setDateDebut] = useState("");
  const [dateFin, setDateFin] = useState("");
  const [heureArrivee, setHeureArrivee] = useState("17:00");
  const [heureDepart, setHeureDepart] = useState("12:00");
  const [prixParNuit, setPrixParNuit] = useState(0);
  const [remiseMode, setRemiseMode] = useState<"euro" | "percent">("euro");
  const [remiseValue, setRemiseValue] = useState("");
  const [options, setOptions] = useState<ContratOptions>(defaultOptions);
  const [arrhesMontant, setArrhesMontant] = useState("");
  const [arrhesDateLimite, setArrhesDateLimite] = useState("");
  const [arrhesAuto, setArrhesAuto] = useState(true);
  const [arrhesDateTouched, setArrhesDateTouched] = useState(false);
  const [datePaiementArrhes, setDatePaiementArrhes] = useState("");
  const [modePaiementArrhes, setModePaiementArrhes] = useState("");
  const [cautionMontant, setCautionMontant] = useState(0);
  const [chequeMenageMontant, setChequeMenageMontant] = useState(0);
  const [cautionTouched, setCautionTouched] = useState(false);
  const [chequeMenageTouched, setChequeMenageTouched] = useState(false);
  const [afficherCautionPhrase, setAfficherCautionPhrase] = useState(true);
  const [afficherChequeMenagePhrase, setAfficherChequeMenagePhrase] = useState(true);
  const [clausesText, setClausesText] = useState("");
  const [statutArrhes, setStatutArrhes] = useState<"non_recu" | "recu">("non_recu");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [createdContract, setCreatedContract] = useState<Contrat | null>(null);
  const [createdPayloadKey, setCreatedPayloadKey] = useState<string | null>(null);
  const [editingContract, setEditingContract] = useState<Contrat | null>(null);
  const [loadingContract, setLoadingContract] = useState(false);
  const [loadingFromReservation, setLoadingFromReservation] = useState(false);
  const [sourceReservationLabel, setSourceReservationLabel] = useState<string | null>(null);
  const [sourceQuoteWarning, setSourceQuoteWarning] = useState<string | null>(null);
  const [quotedStayTotalCents, setQuotedStayTotalCents] = useState<number | null>(null);
  const [sourceQuoteNumber, setSourceQuoteNumber] = useState<string | null>(null);
  const [prefilledReservationGiteId, setPrefilledReservationGiteId] = useState<string | null>(null);
  const [loadedBookingOption, setLoadedBookingOption] = useState<string | null>(null);
  const [linkedReservationId, setLinkedReservationId] = useState<string | null>(null);
  const gites = useDocumentGites({
    setSelectedGiteId: setGiteId,
    setError,
  });

  const minDateFin = useMemo(() => {
    if (!dateDebut) return undefined;
    return nextDayFromInput(dateDebut) || undefined;
  }, [dateDebut]);

  const nbNuitsSelection = useMemo(() => nightsBetweenInputs(dateDebut, dateFin), [dateDebut, dateFin]);

  useEffect(() => {
    if (!isEdit || !id) return;

    const controller = new AbortController();
    let active = true;
    setLoadingContract(true);
    apiFetch<Contrat>(`/contracts/${id}`, { signal: controller.signal })
      .then((data) => {
        if (!active) return;
        setEditingContract(data);
        setGiteId(data.gite_id);
        setLocataireNom(data.locataire_nom);
        setLocataireAdresse(data.locataire_adresse);
        setLocataireTel(data.locataire_tel);
        setLocataireEmail(data.locataire_email ?? "");
        setNbAdultes(data.nb_adultes);
        setNbEnfants(data.nb_enfants_2_17);
        setDateDebut(toDateInputValue(data.date_debut));
        setDateFin(toDateInputValue(data.date_fin));
        setHeureArrivee(data.heure_arrivee);
        setHeureDepart(data.heure_depart);
        setPrixParNuit(Number(data.prix_par_nuit ?? 0));
        setRemiseMode("euro");
        setRemiseValue(data.remise_montant ? String(data.remise_montant) : "");
        setOptions(mergeOptions(data.options));
        setArrhesAuto(false);
        setArrhesMontant(Number(data.arrhes_montant ?? 0).toFixed(2));
        setArrhesDateTouched(true);
        setArrhesDateLimite(toDateInputValue(data.arrhes_date_limite));
        setDatePaiementArrhes(
          toDateInputValue(data.date_paiement_arrhes) ||
            (data.statut_paiement_arrhes === "recu" ? todayInputValue() : "")
        );
        setModePaiementArrhes(data.mode_paiement_arrhes ?? "");
        setCautionTouched(true);
        setChequeMenageTouched(true);
        setCautionMontant(Number(data.caution_montant ?? 0));
        setChequeMenageMontant(Number(data.cheque_menage_montant ?? 0));
        setAfficherCautionPhrase(data.afficher_caution_phrase ?? true);
        setAfficherChequeMenagePhrase(data.afficher_cheque_menage_phrase ?? true);
        setClausesText(typeof data.clauses?.texte_additionnel === "string" ? data.clauses.texte_additionnel : "");
        setStatutArrhes(data.statut_paiement_arrhes ?? "non_recu");
        setLinkedReservationId(data.reservation_id ?? null);
        setSourceReservationLabel(null);
      })
      .catch((err) => {
        if (!active || isAbortError(err)) return;
        setError(err instanceof Error ? err.message : "Erreur lors du chargement du contrat.");
      })
      .finally(() => {
        if (!active) return;
        setLoadingContract(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [id, isEdit]);

  useEffect(() => {
    if (isEdit || !fromReservationId) return;

    const controller = new AbortController();
    let active = true;
    setError(null);
    setLoadingFromReservation(true);
    setSourceReservationLabel(null);
    apiFetch<Reservation>(`/reservations/prefill/${fromReservationId}`, { signal: controller.signal })
      .then((data) => {
        if (!active) return;
        const prefill = buildReservationDocumentPrefill(data);
        setLinkedReservationId(prefill.linkedReservationId);
        setSourceReservationLabel(data.hote_nom);
        setPrefilledReservationGiteId(prefill.giteId);
        setGiteId(prefill.giteId);
        setLocataireNom(prefill.locataireNom);
        setLocataireAdresse(prefill.locataireAdresse);
        setLocataireTel(prefill.locataireTel);
        setLocataireEmail(prefill.locataireEmail);
        setNbAdultes(prefill.nbAdultes);
        setNbEnfants(prefill.nbEnfants);
        setDateDebut(prefill.dateDebut);
        setDateFin(prefill.dateFin);
        setPrixParNuit(prefill.prixParNuit);
        setRemiseMode("euro");
        setRemiseValue(prefill.remiseValue);
        setOptions(prefill.options);
        setArrhesAuto(true);
        setArrhesMontant("");
        setDatePaiementArrhes("");
        setModePaiementArrhes("");
        setClausesText("");
        setStatutArrhes("non_recu");
        if (data.online_payment) {
          setArrhesAuto(false);
          setArrhesMontant(String(data.online_payment.deposit));
          const received = data.online_payment.amount_paid >= data.online_payment.deposit;
          setStatutArrhes(received ? "recu" : "non_recu");
          setDatePaiementArrhes(received ? data.online_payment.paid_at.slice(0, 10) : "");
          setModePaiementArrhes(received ? "Stripe" : "");
        }
      })
      .catch((err) => {
        if (!active || isAbortError(err)) return;
        setLinkedReservationId(null);
        setSourceReservationLabel(null);
        setPrefilledReservationGiteId(null);
        setLocataireEmail("");
        setError(err instanceof Error ? err.message : "Erreur lors du préremplissage.");
      })
      .finally(() => {
        if (!active) return;
        setLoadingFromReservation(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [isEdit, fromReservationId]);

  useEffect(() => {
    if (!fromBookingRequestId) return;
    const controller = new AbortController();
    setLoadingFromReservation(true);
    setError(null);
    apiFetch<BookingRequest>(`/booking-requests/${fromBookingRequestId}`, { signal: controller.signal })
      .then((request) => {
        if (controller.signal.aborted) return;
        if (request.status !== "option" || request.contract) {
          throw new Error("Ouvrez la demande pour retrouver son contrat ou vérifier le statut de l’option.");
        }
        setLoadedBookingOption(request.id);
        setLinkedReservationId(null);
        setSourceReservationLabel(request.hote_nom);
        setPrefilledReservationGiteId(request.gite_id);
        setGiteId(request.gite_id);
        setLocataireNom(request.hote_nom);
        setLocataireAdresse("");
        setLocataireTel(request.telephone ?? "");
        setLocataireEmail(request.email ?? "");
        setNbAdultes(request.nb_adultes);
        setNbEnfants(request.nb_enfants_2_17);
        setDateDebut(toDateInputValue(request.date_entree));
        setDateFin(toDateInputValue(request.date_sortie));
        setPrixParNuit(request.pricing_snapshot.montant_hebergement / request.nb_nuits);
        setRemiseMode("euro");
        setRemiseValue("");
        setOptions(mergeOptions(request.options));
        setArrhesDateTouched(true);
        setArrhesDateLimite(toDateInputValue(request.hold_expires_at));
        setArrhesAuto(false);
        setArrhesMontant(String(request.pricing_snapshot.arrhes_theoriques));
        setStatutArrhes("non_recu");
        setDatePaiementArrhes("");
        setModePaiementArrhes("");
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Impossible de charger l’option.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingFromReservation(false);
      });
    return () => controller.abort();
  }, [fromBookingRequestId]);

  useEffect(() => {
    if (!fromQuoteId || !fromQuoteStayId) return;
    const controller = new AbortController();
    setLoadingFromReservation(true);
    setError(null);
    apiFetch<{
      number: string;
      customer_name: string;
      customer_address: string;
      customer_phone: string;
      customer_email: string;
      stay: QuoteStay;
      stay_total_cents: number;
      proposal_discount: { mode: "amount" | "percent"; value: number };
      has_other_lines: boolean;
    }>(`/quotes/${fromQuoteId}/contract-prefill/${fromQuoteStayId}`, { signal: controller.signal })
      .then((source) => {
        if (controller.signal.aborted) return;
        const stay = source.stay;
        const nights = quoteNights(stay);
        const option = (label: string) => stay.options.find((item) => item.label === label);
        const draps = option("Draps");
        const linge = option("Linge de toilette");
        const menage = option("Ménage");
        const depart = option("Départ tardif");
        const chiens = option("Animal par nuit");
        setGiteId(stay.gite_id);
        setPrefilledReservationGiteId(stay.gite_id);
        setSourceReservationLabel(source.customer_name);
        setSourceQuoteNumber(source.number);
        setLocataireNom(source.customer_name);
        setLocataireAdresse(source.customer_address);
        setLocataireTel(source.customer_phone);
        setLocataireEmail(source.customer_email);
        setNbAdultes(stay.adults);
        setNbEnfants(stay.children);
        setDateDebut(stay.date_start);
        setDateFin(stay.date_end);
        setPrixParNuit(stay.nightly_price);
        setRemiseMode("euro");
        setRemiseValue(String(quoteDiscountCents(nights * quoteCents(stay.nightly_price), stay.discount) / 100));
        setOptions(mergeOptions({
          draps: { enabled: Boolean(draps), nb_lits: draps?.quantity ?? 0, prix_unitaire: draps?.unit_price, offert: draps?.offered ?? false },
          linge_toilette: { enabled: Boolean(linge), nb_personnes: linge?.quantity ?? 0, offert: linge?.offered ?? false },
          menage: { enabled: Boolean(menage), offert: menage?.offered ?? false },
          depart_tardif: { enabled: Boolean(depart), prix_forfait: depart?.unit_price, offert: depart?.offered ?? false },
          chiens: { enabled: Boolean(chiens), nb: chiens ? Math.max(1, Math.round(chiens.quantity / Math.max(1, nights))) : 0, prix_unitaire: chiens?.unit_price, offert: chiens?.offered ?? false },
          regle_animaux_acceptes: Boolean(chiens),
        }));
        setQuotedStayTotalCents(source.stay_total_cents);
        setSourceQuoteWarning(source.has_other_lines || source.proposal_discount.value > 0
          ? "La proposition acceptée contient d’autres lignes ou une remise globale. Ce contrat reprend uniquement ce séjour ; vérifiez le montant avant de l’enregistrer."
          : null);
        setArrhesAuto(true);
        setArrhesMontant("");
        setStatutArrhes("non_recu");
        setDatePaiementArrhes("");
        setModePaiementArrhes("");
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Impossible de charger le devis.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingFromReservation(false);
      });
    return () => controller.abort();
  }, [fromQuoteId, fromQuoteStayId]);

  useEffect(() => {
    if (fromQuoteId) return;
    setSourceQuoteWarning(null);
    setQuotedStayTotalCents(null);
    setSourceQuoteNumber(null);
  }, [fromQuoteId]);

  useEffect(() => {
    if (isEdit || fromReservationId || fromBookingRequestId || fromQuoteId) return;
    setLoadingFromReservation(false);
    setSourceReservationLabel(null);
    setPrefilledReservationGiteId(null);
    setLinkedReservationId(null);
    setLocataireEmail("");
  }, [isEdit, fromReservationId, fromBookingRequestId, fromQuoteId]);

  useEffect(() => {
    if (isEdit && editingContract && giteId === editingContract.gite_id) return;
    setCautionTouched(false);
    setChequeMenageTouched(false);
  }, [giteId, isEdit, editingContract]);

  const {
    selectedGite,
    prixNuitListe,
    remiseMontant,
    totals,
    arrhesRate,
    arrhesAutoValue,
    drapsTarif,
    lingeTarif,
    menageTarif,
    departTardifTarif,
    chiensTarif,
    regleAnimauxAcceptes,
    regleBoisPremiereFlambee,
    regleTiersPersonnesInfo,
  } = useRentalFormPricing({
    gites,
    giteId,
    dateDebut,
    dateFin,
    prixParNuit,
    remiseMode,
    remiseValue,
    nbAdultes,
    nbEnfants,
    arrhesMontant,
    options,
  });

  const fixedOptionTerms = Boolean(fromBookingRequestId || editingContract?.booking_request_id);

  useEffect(() => {
    if (!fromQuoteId || !selectedGite || prefilledReservationGiteId !== selectedGite.id) return;
    setOptions((previous) => ({
      ...previous,
      regle_animaux_acceptes: selectedGite.regle_animaux_acceptes,
      regle_bois_premiere_flambee: selectedGite.regle_bois_premiere_flambee,
      regle_tiers_personnes_info: selectedGite.regle_tiers_personnes_info,
    }));
  }, [fromQuoteId, selectedGite, prefilledReservationGiteId]);

  const updateOption = (key: ServiceOptionKey, value: any) => {
    setOptions((prev) => ({ ...prev, [key]: { ...prev[key], ...value } }));
  };

  const updateRule = (key: RuleOptionKey, value: boolean) => {
    setOptions((prev) => ({ ...prev, [key]: value }));
  };

  useEffect(() => {
    if (!selectedGite || fixedOptionTerms || fromQuoteId) return;
    if (prixNuitListe.length > 0 && !prixNuitListe.includes(prixParNuit)) {
      setPrixParNuit(prixNuitListe[0]);
    }
  }, [selectedGite, prixNuitListe, prixParNuit, fixedOptionTerms, fromQuoteId]);

  useEffect(() => {
    if (!selectedGite) return;
    if (isEdit && editingContract && selectedGite.id === editingContract.gite_id) return;
    if (!isEdit && !fromBookingRequestId && prefilledReservationGiteId === selectedGite.id) return;
    setHeureArrivee(selectedGite.heure_arrivee_defaut || "17:00");
    setHeureDepart(selectedGite.heure_depart_defaut || "12:00");
  }, [selectedGite, isEdit, editingContract, prefilledReservationGiteId, fromBookingRequestId]);

  useEffect(() => {
    if (!selectedGite) return;
    if (isEdit && editingContract && selectedGite.id === editingContract.gite_id) return;
    if (!isEdit && prefilledReservationGiteId && selectedGite.id === prefilledReservationGiteId) return;
    setOptions((prev) => ({
      ...prev,
      regle_animaux_acceptes: selectedGite.regle_animaux_acceptes,
      regle_bois_premiere_flambee: selectedGite.regle_bois_premiere_flambee,
      regle_tiers_personnes_info: selectedGite.regle_tiers_personnes_info,
    }));
  }, [selectedGite?.id, isEdit, editingContract, prefilledReservationGiteId]);

  useEffect(() => {
    if (!selectedGite) return;
    if (isEdit && editingContract && selectedGite.id === editingContract.gite_id) return;
    if (!isEdit && prefilledReservationGiteId && selectedGite.id === prefilledReservationGiteId) return;
    setNbAdultes(clampDocumentAdults(selectedGite.nb_adultes_habituel ?? selectedGite.nb_adultes_max, selectedGite));
    setNbEnfants(0);
  }, [selectedGite, isEdit, editingContract, prefilledReservationGiteId]);

  useEffect(() => {
    setNbEnfants((current) => clampDocumentChildren(current, selectedGite, nbAdultes));
  }, [selectedGite, nbAdultes]);

  useEffect(() => {
    if (regleAnimauxAcceptes) return;
    setOptions((prev) => {
      const chiens = prev.chiens ?? { enabled: false, nb: 0, offert: false };
      if (!chiens.enabled && !chiens.offert && (chiens.nb ?? 0) === 0) return prev;
      return { ...prev, chiens: { ...chiens, enabled: false, offert: false, nb: 0 } };
    });
  }, [regleAnimauxAcceptes]);

  useEffect(() => {
    if (!selectedGite) return;
    if (!cautionTouched) setCautionMontant(Number(selectedGite.caution_montant_defaut ?? 0));
    if (!chequeMenageTouched) setChequeMenageMontant(Number(selectedGite.cheque_menage_montant_defaut ?? 0));
  }, [selectedGite, cautionTouched, chequeMenageTouched]);

  useEffect(() => {
    if (!arrhesDateTouched && !arrhesDateLimite) {
      setArrhesDateLimite(formatDateInput(addDays(new Date(), 15)));
    }
  }, [arrhesDateLimite, arrhesDateTouched]);

  useEffect(() => {
    if (!arrhesAuto) return;
    if (Number.isFinite(arrhesAutoValue)) setArrhesMontant(arrhesAutoValue.toFixed(2));
  }, [arrhesAuto, arrhesAutoValue]);

  useEffect(() => {
    if (statutArrhes !== "recu" || datePaiementArrhes) return;
    setDatePaiementArrhes(todayInputValue());
  }, [statutArrhes, datePaiementArrhes]);

  const adultesMax = useMemo(() => getDocumentAdultsMax(selectedGite), [selectedGite]);
  const enfantsConfiguredMax = useMemo(() => getDocumentChildrenConfiguredMax(selectedGite), [selectedGite]);
  const enfantsMax = useMemo(() => getDocumentChildrenMax(selectedGite, nbAdultes), [selectedGite, nbAdultes]);
  const adultOptions = useMemo(() => Array.from({ length: adultesMax + 1 }, (_, index) => index), [adultesMax]);
  const childrenOptions = useMemo(() => Array.from({ length: enfantsMax + 1 }, (_, index) => index), [enfantsMax]);

  const previewPayload = useMemo(() => {
    const payload: any = {
      gite_id: giteId,
      locataire_nom: locataireNom,
      locataire_adresse: locataireAdresse,
      locataire_tel: locataireTel,
      locataire_email: locataireEmail,
      nb_adultes: nbAdultes,
      nb_enfants_2_17: nbEnfants,
      date_debut: dateDebut,
      heure_arrivee: heureArrivee,
      date_fin: dateFin,
      heure_depart: heureDepart,
      prix_par_nuit: prixParNuit,
      remise_montant: remiseMontant,
      options,
      arrhes_date_limite: arrhesDateLimite,
      caution_montant: cautionMontant,
      cheque_menage_montant: chequeMenageMontant,
      afficher_caution_phrase: afficherCautionPhrase,
      afficher_cheque_menage_phrase: afficherChequeMenagePhrase,
      clauses: clausesText ? { texte_additionnel: clausesText } : {},
      statut_paiement_arrhes: statutArrhes,
      reservation_id: linkedReservationId,
      booking_request_id: loadedBookingOption ?? undefined,
      notes: sourceQuoteNumber ? `Issu du devis ${sourceQuoteNumber}` : undefined,
    };

    if (arrhesMontant.trim()) {
      payload.arrhes_montant = Number(arrhesMontant);
    }
    if (statutArrhes === "recu" && datePaiementArrhes) {
      payload.date_paiement_arrhes = datePaiementArrhes;
    }
    if (statutArrhes === "recu" && modePaiementArrhes) {
      payload.mode_paiement_arrhes = modePaiementArrhes;
    }

    return payload;
  }, [
    giteId,
    locataireNom,
    locataireAdresse,
    locataireTel,
    locataireEmail,
    nbAdultes,
    nbEnfants,
    dateDebut,
    heureArrivee,
    dateFin,
    heureDepart,
    prixParNuit,
    remiseMontant,
    options,
    arrhesDateLimite,
    cautionMontant,
    chequeMenageMontant,
    afficherCautionPhrase,
    afficherChequeMenagePhrase,
    clausesText,
    statutArrhes,
    arrhesMontant,
    datePaiementArrhes,
    modePaiementArrhes,
    linkedReservationId,
    loadedBookingOption,
    sourceQuoteNumber,
  ]);

  const payloadKey = useMemo(() => JSON.stringify(previewPayload), [previewPayload]);

  const previewDatesValid = useMemo(() => {
    return isDocumentDateRangeValid(dateDebut, dateFin);
  }, [dateDebut, dateFin]);

  const previewReady = Boolean(giteId && (!dateDebut || !dateFin || previewDatesValid));
  const { previewHtml, previewError, previewLoading, previewOverflow } = useHtmlPreview({
    url: "/api/contracts/preview-html",
    payload: previewPayload,
    ready: previewReady,
    overflowHeader: "X-Contract-Overflow",
    overflowAfterHeader: "X-Contract-Overflow-After",
    compactHeader: "X-Contract-Compact",
  });

  const previewOverflowStatus =
    !previewLoading && !previewError && previewOverflow?.after
      ? {
          tone: "error" as const,
          message:
            "Dépassement persistant : le contrat dépasse encore une page malgré plusieurs niveaux de réduction.",
        }
      : !previewLoading && !previewError && previewOverflow?.before && !previewOverflow.after
        ? {
            tone: "ok" as const,
            message: "Dépassement détecté puis corrigé : après ajustement, la page 1 ne dépasse plus.",
          }
        : null;

  const { clearFieldError, getFieldClassName, renderFieldError } = useDocumentFieldErrors(fieldErrors, setFieldErrors);

  useEffect(() => {
    if (createdContract && createdPayloadKey && payloadKey !== createdPayloadKey) {
      setCreatedContract(null);
      setCreatedPayloadKey(null);
    }
  }, [payloadKey, createdContract, createdPayloadKey]);

  const submit = useDocumentSubmit<Contrat, ContractFieldKey>({
    endpointBase: "/contracts",
    id,
    isEdit,
    canSubmit: Boolean(giteId) && (!fromBookingRequestId || loadedBookingOption === fromBookingRequestId),
    payload: previewPayload,
    payloadKey,
    getValidationFieldErrors,
    setSaving,
    setError,
    setFieldErrors,
    setCreatedDocument: setCreatedContract,
    setCreatedPayloadKey,
    setEditingDocument: setEditingContract,
    unknownErrorMessage: "Erreur lors de l'enregistrement du contrat.",
  });

  const downloadPdf = () => {
    if (!createdContract) return;
    window.open(`/api/contracts/${createdContract.id}/pdf`, "_blank");
  };

  const handleDateDebutChange = (value: string) => {
    setDateDebut(value);
    if (!value) return;

    const nextMinDateFin = nextDayFromInput(value);
    if (!nextMinDateFin) return;

    setDateFin((previous) => {
      if (!previous) return nextMinDateFin;
      return previous < nextMinDateFin ? nextMinDateFin : previous;
    });
  };

  if (isEdit && loadingContract && !editingContract) return <div>Chargement...</div>;

  return (
    <div>
      {error && <div className="note">{error}</div>}
      {!isEdit && loadingFromReservation && <div className="note">Préremplissage du contrat...</div>}
      {!isEdit && !loadingFromReservation && sourceReservationLabel && (
        <div className="note note--success">Contrat prérempli depuis {fromQuoteId ? "le devis accepté" : fromBookingRequestId ? "la demande en option" : "la réservation"} de {sourceReservationLabel}.</div>
      )}
      {fromQuoteId && sourceQuoteWarning && <div className="note">{sourceQuoteWarning}</div>}
      {fromQuoteId && quotedStayTotalCents !== null && Math.round(totals.totalGlobal * 100) !== quotedStayTotalCents && (
        <div className="note">Le montant de ce contrat ({formatEuro(totals.totalGlobal)}) diffère du séjour dans le devis ({formatEuro(quotedStayTotalCents / 100)}). Vérifiez les options et la taxe de séjour avant de continuer.</div>
      )}
      <div className="card">
        <div className="section-title">Infos locataire</div>
        <div className="grid-2">
          <label className={getFieldClassName("gite_id")}>
            Gîte
            <select
              value={giteId}
              disabled={fixedOptionTerms}
              onChange={(e) => {
                clearFieldError("gite_id");
                setGiteId(e.target.value);
                setOptions(previous => ({ ...previous, tourist_tax: (() => { const settings = gites.find(gite => gite.id === e.target.value)?.taxe_sejour_config; return settings ? createTouristTaxStay(settings) : undefined; })() }));
              }}
            >
              {gites.map((gite) => (
                <option key={gite.id} value={gite.id}>
                  {gite.nom}
                </option>
              ))}
            </select>
            {renderFieldError("gite_id")}
          </label>
          <label className={getFieldClassName("locataire_nom")}>
            Nom locataire
            <input
              value={locataireNom}
              onChange={(e) => {
                clearFieldError("locataire_nom");
                setLocataireNom(e.target.value);
              }}
            />
            {renderFieldError("locataire_nom")}
          </label>
          <label className={getFieldClassName("locataire_adresse")}>
            Adresse locataire (optionnel)
            <input
              value={locataireAdresse}
              onChange={(e) => {
                clearFieldError("locataire_adresse");
                setLocataireAdresse(e.target.value);
              }}
            />
            {renderFieldError("locataire_adresse")}
          </label>
          <label className={getFieldClassName("locataire_tel")}>
            Téléphone locataire
            <input
              value={locataireTel}
              onChange={(e) => {
                clearFieldError("locataire_tel");
                setLocataireTel(e.target.value);
              }}
            />
            {renderFieldError("locataire_tel")}
          </label>
          <label className={getFieldClassName("locataire_email")}>
            Email locataire (optionnel)
            <input
              type="email"
              value={locataireEmail}
              onChange={(e) => {
                clearFieldError("locataire_email");
                setLocataireEmail(e.target.value);
              }}
            />
            {renderFieldError("locataire_email")}
          </label>
          <div className="help-field">
            <label className={getFieldClassName("nb_adultes")}>
              Adultes
              <select
                value={nbAdultes}
                onChange={(e) => {
                  clearFieldError("nb_adultes");
                  setNbAdultes(clampDocumentAdults(Number(e.target.value), selectedGite));
                }}
              >
                {adultOptions.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
              <div className="field-hint">Max {adultesMax} adulte(s) pour ce gîte.</div>
              {renderFieldError("nb_adultes")}
            </label>
            <HelpPopover
              label="Adultes et taxe de séjour"
              documentationHref={helpDocumentation(
                "docs/tourist-tax.md",
                "séjours-et-documents",
              )}
            >
              Les adultes sont pris en compte pour calculer la taxe de séjour, après
              exonérations.
            </HelpPopover>
          </div>
          <label className={getFieldClassName("nb_enfants_2_17")}>
            Enfants
            <select
              value={nbEnfants}
              onChange={(e) => {
                clearFieldError("nb_enfants_2_17");
                setNbEnfants(clampDocumentChildren(Number(e.target.value), selectedGite, nbAdultes));
              }}
            >
              {childrenOptions.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            <div className="field-hint">
              {enfantsConfiguredMax === 0
                ? "Aucun enfant configuré pour ce gîte."
                : `Max ${enfantsMax} enfant(s) avec ${nbAdultes} adulte(s) sélectionné(s).`}
            </div>
            {renderFieldError("nb_enfants_2_17")}
          </label>
        </div>
      </div>

      <div className="card">
        <div className="section-title">Période</div>
        <div className="grid-2">
          <div className="field-group">
            <div className="field-group__header">
              <div className="field-group__label">Dates</div>
              <div className={`nights-chip${nbNuitsSelection ? "" : " nights-chip--muted"}`}>
                {nbNuitsSelection ? `${nbNuitsSelection} nuit${nbNuitsSelection > 1 ? "s" : ""}` : "Durée à définir"}
              </div>
            </div>
            <div className="field-row">
              <label className={getFieldClassName("date_debut")}>
                Début
                <input
                  type="date"
                  value={dateDebut}
                  readOnly={fixedOptionTerms}
                  onChange={(e) => {
                    clearFieldError("date_debut");
                    handleDateDebutChange(e.target.value);
                  }}
                />
                {renderFieldError("date_debut")}
              </label>
              <label className={getFieldClassName("date_fin")}>
                Fin
                <input
                  type="date"
                  value={dateFin}
                  readOnly={fixedOptionTerms}
                  min={minDateFin}
                  onChange={(e) => {
                    clearFieldError("date_fin");
                    setDateFin(e.target.value);
                  }}
                />
                {renderFieldError("date_fin")}
              </label>
            </div>
          </div>
          <div className="field-group">
            <div className="field-group__label">Horaires</div>
            <div className="field-row">
              <label className={getFieldClassName("heure_arrivee")}>
                Arrivée
                <input
                  type="time"
                  value={heureArrivee}
                  onChange={(e) => {
                    clearFieldError("heure_arrivee");
                    setHeureArrivee(e.target.value);
                  }}
                />
                {renderFieldError("heure_arrivee")}
              </label>
              <label className={getFieldClassName("heure_depart")}>
                Départ
                <input
                  type="time"
                  value={heureDepart}
                  onChange={(e) => {
                    clearFieldError("heure_depart");
                    setHeureDepart(e.target.value);
                  }}
                />
                {renderFieldError("heure_depart")}
              </label>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="section-title">Tarif & Paiement</div>
        <div className="grid-2">
          <div className="field-group">
            <div className="field-group__label">Tarif séjour</div>
            <label className={getFieldClassName("prix_par_nuit")}>
              {fixedOptionTerms ? "Prix moyen par nuit" : "Prix par nuit"}
              {!fixedOptionTerms && prixNuitListe.length > 0 ? (
                <select
                  value={prixParNuit}
                  onChange={(e) => {
                    clearFieldError("prix_par_nuit");
                    setPrixParNuit(Number(e.target.value));
                  }}
                >
                  {prixNuitListe.map((prix, index) => (
                    <option key={`${prix}-${index}`} value={prix}>
                      {formatEuro(prix)}
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <input
                    type="number"
                    step={fixedOptionTerms ? "any" : 1}
                    value={prixParNuit}
                    onChange={(e) => {
                      clearFieldError("prix_par_nuit");
                      setPrixParNuit(Number(e.target.value));
                    }}
                  />
                  {!fixedOptionTerms ? <div className="field-hint">Ajoutez des tarifs dans la gestion des gîtes.</div> : null}
                </>
              )}
              {renderFieldError("prix_par_nuit")}
            </label>
            <div className={getFieldClassName("remise_montant")}>
              Remise
              <div className="field-row field-row--compact">
                <input
                  type="number"
                  step={1}
                  value={remiseValue}
                  onChange={(e) => {
                    clearFieldError("remise_montant");
                    setRemiseValue(e.target.value);
                  }}
                />
                <select value={remiseMode} onChange={(e) => setRemiseMode(e.target.value as "euro" | "percent")}>
                  <option value="euro">€</option>
                  <option value="percent">%</option>
                </select>
              </div>
              <div className="field-hint">Soit {formatEuro(remiseMontant)}</div>
              {renderFieldError("remise_montant")}
            </div>
          </div>

          <div className="field-group">
            <div className="field-group__label">Arrhes</div>
            <div className={getFieldClassName("arrhes_montant")}>
              Montant
              <div className="field-row field-row--compact">
                <input
                  type="number"
                  step={1}
                  value={arrhesMontant}
                  onChange={(e) => {
                    clearFieldError("arrhes_montant");
                    setArrhesAuto(false);
                    setArrhesMontant(e.target.value);
                  }}
                />
                <div className="switch-group">
                  <span>Auto</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={arrhesAuto}
                      onChange={(e) => setArrhesAuto(e.target.checked)}
                    />
                    <span className="slider" />
                  </label>
                </div>
              </div>
              <div className="field-hint">
                {Math.round(arrhesRate * 100)}% du séjour: {formatEuro(arrhesAutoValue)}
              </div>
              {renderFieldError("arrhes_montant")}
            </div>
            <label className={getFieldClassName("arrhes_date_limite")}>
              {fixedOptionTerms ? "Échéance de l’option" : "Date limite arrhes"}
              <input
                type="date"
                value={arrhesDateLimite}
                  readOnly={fixedOptionTerms}
                onChange={(e) => {
                  clearFieldError("arrhes_date_limite");
                  setArrhesDateTouched(true);
                  setArrhesDateLimite(e.target.value);
                }}
              />
              {renderFieldError("arrhes_date_limite")}
            </label>
            <label className={getFieldClassName("statut_paiement_arrhes")}>
              Statut arrhes
              <select
                value={statutArrhes}
                disabled={Boolean(editingContract?.payments_managed)}
                onChange={(e) => {
                  clearFieldError("statut_paiement_arrhes");
                  const nextStatus = e.target.value as "non_recu" | "recu";
                  if (nextStatus === "recu" && !datePaiementArrhes) {
                    setDatePaiementArrhes(todayInputValue());
                  }
                  setStatutArrhes(nextStatus);
                }}
              >
                <option value="non_recu">Non reçues</option>
                <option value="recu">Reçues</option>
              </select>
              {renderFieldError("statut_paiement_arrhes")}
            </label>
            {statutArrhes === "recu" ? (
              <>
                <label className={getFieldClassName("date_paiement_arrhes")}>
                  Date de paiement
                  <input
                    type="date"
                    value={datePaiementArrhes}
                    disabled={Boolean(editingContract?.payments_managed)}
                    onChange={(e) => {
                      clearFieldError("date_paiement_arrhes");
                      setDatePaiementArrhes(e.target.value);
                    }}
                  />
                  {renderFieldError("date_paiement_arrhes")}
                </label>
                <label className={getFieldClassName("mode_paiement_arrhes")}>
                  Mode de paiement
                  <select
                    value={modePaiementArrhes}
                    disabled={Boolean(editingContract?.payments_managed)}
                    onChange={(e) => {
                      clearFieldError("mode_paiement_arrhes");
                      setModePaiementArrhes(e.target.value);
                    }}
                  >
                    <option value="">Non renseigné</option>
                    <option value="Chèque">Chèque</option>
                    <option value="Virement">Virement</option>
                    <option value="Stripe">Stripe — carte bancaire</option>
                    <option value="Espèces">Espèces</option>
                    <option value="Carte">Carte</option>
                    <option value="Versement plateforme">Versement plateforme</option>
                    <option value="Autre">Autre</option>
                    <option value="A définir">A définir</option>
                  </select>
                  {renderFieldError("mode_paiement_arrhes")}
                </label>
              </>
            ) : null}
          </div>

          <div className="field-group">
            <div className="field-group__label">Garanties</div>
            <label className={getFieldClassName("caution_montant")}>
              Caution
              <div className="field-row field-row--compact">
                <input
                  type="number"
                  step={1}
                  value={cautionMontant}
                  onChange={(e) => {
                    clearFieldError("caution_montant");
                    setCautionTouched(true);
                    setCautionMontant(Number(e.target.value));
                  }}
                />
                <div className="switch-group">
                  <span>Afficher</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={afficherCautionPhrase}
                      onChange={(e) => setAfficherCautionPhrase(e.target.checked)}
                    />
                    <span className="slider" />
                  </label>
                </div>
              </div>
              {renderFieldError("caution_montant")}
            </label>
            <label className={getFieldClassName("cheque_menage_montant")}>
              Chèque ménage
              <div className="field-row field-row--compact">
                <input
                  type="number"
                  step={1}
                  value={chequeMenageMontant}
                  onChange={(e) => {
                    clearFieldError("cheque_menage_montant");
                    setChequeMenageTouched(true);
                    setChequeMenageMontant(Number(e.target.value));
                  }}
                />
                <div className="switch-group">
                  <span>Afficher</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={afficherChequeMenagePhrase}
                      onChange={(e) => setAfficherChequeMenagePhrase(e.target.checked)}
                    />
                    <span className="slider" />
                  </label>
                </div>
              </div>
              {renderFieldError("cheque_menage_montant")}
            </label>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="section-title">Options</div>
        <TouristTaxStayEditor value={options.tourist_tax} settings={selectedGite?.taxe_sejour_config}
          onChange={tourist_tax => setOptions(previous => ({ ...previous, tourist_tax }))}
          nights={totals.nbNuits} adults={nbAdultes} children={nbEnfants}
          accommodation={totals.totalSansOptions} start={dateDebut}
          initialize={!isEdit && !fromReservationId && !fromBookingRequestId && !fromQuoteId} />
        <div className="option-grid">
          <div className="option-card option-card--rules">
            <div className="option-title">Règles du gîte</div>
            <div className="rule-list">
              <div className="rule-row">
                <div className="rule-info">
                  <div className="rule-title">Animaux acceptés</div>
                  <div className="rule-sub">Active l'option chiens sur le contrat.</div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={regleAnimauxAcceptes}
                    onChange={(e) => updateRule("regle_animaux_acceptes", e.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <div className="rule-row">
                <div className="rule-info">
                  <div className="rule-title">Bois première flambée</div>
                  <div className="rule-sub">Mention dans les notes du contrat.</div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={regleBoisPremiereFlambee}
                    onChange={(e) => updateRule("regle_bois_premiere_flambee", e.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <div className="rule-row">
                <div className="rule-info">
                  <div className="rule-title">Info tiers personnes</div>
                  <div className="rule-sub">Mention dans les notes du contrat.</div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={regleTiersPersonnesInfo}
                    onChange={(e) => updateRule("regle_tiers_personnes_info", e.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
            </div>
          </div>

          <div className="option-card">
            <div className="option-row">
              <div>
                <div className="option-title">Draps</div>
                <div className="option-sub">{formatEuro(drapsTarif)} / lit / séjour</div>
              </div>
              <div className="option-actions">
                <div className="switch-group">
                  <span>Activer</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={options.draps?.enabled}
                      onChange={(e) =>
                        updateOption("draps", {
                          enabled: e.target.checked,
                          offert: e.target.checked ? options.draps?.offert ?? false : false,
                        })
                      }
                    />
                    <span className="slider" />
                  </label>
                </div>
                <div className="switch-group">
                  <span>Offert</span>
                  <label className="switch switch--pink">
                    <input
                      type="checkbox"
                      checked={options.draps?.offert}
                      disabled={!options.draps?.enabled}
                      onChange={(e) => updateOption("draps", { offert: e.target.checked })}
                    />
                    <span className="slider" />
                  </label>
                </div>
              </div>
            </div>
            <div className="option-inputs">
              <label className="field field-inline">
                Lits
                <input
                  type="number"
                  value={options.draps?.nb_lits ?? 0}
                  disabled={!options.draps?.enabled}
                  onChange={(e) => updateOption("draps", { nb_lits: Number(e.target.value) })}
                />
              </label>
              <label className="field field-inline">
                Prix / lit
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={options.draps?.prix_unitaire ?? drapsTarif}
                  disabled={!options.draps?.enabled}
                  onChange={(e) => updateOption("draps", { prix_unitaire: Number(e.target.value) })}
                />
              </label>
            </div>
          </div>

          <div className="option-card">
            <div className="option-row">
              <div>
                <div className="option-title">Linge de toilette</div>
                <div className="option-sub">{formatEuro(lingeTarif)} / personne / séjour</div>
              </div>
              <div className="option-actions">
                <div className="switch-group">
                  <span>Activer</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={options.linge_toilette?.enabled}
                      onChange={(e) =>
                        updateOption("linge_toilette", {
                          enabled: e.target.checked,
                          offert: e.target.checked ? options.linge_toilette?.offert ?? false : false,
                        })
                      }
                    />
                    <span className="slider" />
                  </label>
                </div>
                <div className="switch-group">
                  <span>Offert</span>
                  <label className="switch switch--pink">
                    <input
                      type="checkbox"
                      checked={options.linge_toilette?.offert}
                      disabled={!options.linge_toilette?.enabled}
                      onChange={(e) => updateOption("linge_toilette", { offert: e.target.checked })}
                    />
                    <span className="slider" />
                  </label>
                </div>
              </div>
            </div>
            <div className="option-inputs">
              <label className="field field-inline">
                Personnes
                <input
                  type="number"
                  value={options.linge_toilette?.nb_personnes ?? 0}
                  disabled={!options.linge_toilette?.enabled}
                  onChange={(e) => updateOption("linge_toilette", { nb_personnes: Number(e.target.value) })}
                />
              </label>
            </div>
          </div>

          <div className="option-card">
            <div className="option-row">
              <div>
                <div className="option-title">Ménage fin de séjour</div>
                <div className="option-sub">Forfait {formatEuro(menageTarif)}</div>
              </div>
              <div className="option-actions">
                <div className="switch-group">
                  <span>Prévu</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={options.menage?.enabled}
                      onChange={(e) =>
                        updateOption("menage", {
                          enabled: e.target.checked,
                          inclus: e.target.checked ? options.menage?.inclus ?? false : false,
                          offert: e.target.checked ? options.menage?.offert ?? false : false,
                        })
                      }
                    />
                    <span className="slider" />
                  </label>
                </div>
              </div>
            </div>
            {options.menage?.enabled ? (
              <CleaningBillingControl value={getCleaningBillingMode(options.menage)}
                onChange={(mode) => updateOption("menage", cleaningBillingPatch(mode))} />
            ) : null}
          </div>

          <div className="option-card">
            <div className="option-row">
              <div>
                <div className="option-title">Départ tardif</div>
                <div className="option-sub">Forfait actuel {formatEuro(departTardifTarif)}</div>
              </div>
              <div className="option-actions">
                <div className="switch-group">
                  <span>Activer</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={options.depart_tardif?.enabled}
                      onChange={(e) => {
                        updateOption("depart_tardif", {
                          enabled: e.target.checked,
                          offert: e.target.checked ? options.depart_tardif?.offert ?? false : false,
                        });
                        if (e.target.checked) {
                          clearFieldError("heure_depart");
                          setHeureDepart("17:00");
                        }
                      }}
                    />
                    <span className="slider" />
                  </label>
                </div>
                <div className="switch-group">
                  <span>Offert</span>
                  <label className="switch switch--pink">
                    <input
                      type="checkbox"
                      checked={options.depart_tardif?.offert}
                      disabled={!options.depart_tardif?.enabled}
                      onChange={(e) => updateOption("depart_tardif", { offert: e.target.checked })}
                    />
                    <span className="slider" />
                  </label>
                </div>
              </div>
            </div>
            <div className="option-inputs">
              <label className="field field-inline">
                Prix forfait
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={options.depart_tardif?.prix_forfait ?? departTardifTarif}
                  disabled={!options.depart_tardif?.enabled}
                  onChange={(e) => updateOption("depart_tardif", { prix_forfait: Number(e.target.value) })}
                />
              </label>
            </div>
          </div>

          {regleAnimauxAcceptes && (
            <div className="option-card">
              <div className="option-row">
                <div>
                  <div className="option-title">Chiens</div>
                  <div className="option-sub">{formatEuro(chiensTarif)} / nuit / chien</div>
                </div>
                <div className="option-actions">
                  <div className="switch-group">
                    <span>Activer</span>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={options.chiens?.enabled}
                        onChange={(e) =>
                          updateOption("chiens", {
                            enabled: e.target.checked,
                            offert: e.target.checked ? options.chiens?.offert ?? false : false,
                          })
                        }
                      />
                      <span className="slider" />
                    </label>
                  </div>
                  <div className="switch-group">
                    <span>Offert</span>
                    <label className="switch switch--pink">
                      <input
                        type="checkbox"
                        checked={options.chiens?.offert}
                        disabled={!options.chiens?.enabled}
                        onChange={(e) => updateOption("chiens", { offert: e.target.checked })}
                      />
                      <span className="slider" />
                    </label>
                  </div>
                </div>
              </div>
              <div className="option-inputs">
                <label className="field field-inline">
                  Chiens
                  <input
                    type="number"
                    value={options.chiens?.nb ?? 0}
                    disabled={!options.chiens?.enabled}
                    onChange={(e) => updateOption("chiens", { nb: Number(e.target.value) })}
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="section-title">Clauses</div>
        <div className="grid-2">
          <label className="field">
            Clause additionnelle
            <textarea value={clausesText} onChange={(e) => setClausesText(e.target.value)} rows={3} />
          </label>
        </div>
      </div>

      <div className="card">
        <div className="section-title">{isEdit ? "Mise à jour" : "Création"}</div>
        <div className="actions">
          <button onClick={submit} disabled={saving}>
            {saving ? (isEdit ? "Mise à jour..." : "Création...") : isEdit ? "Mettre à jour le contrat" : "Créer le contrat"}
          </button>
          {createdContract && (
            <>
              <button className="secondary" onClick={downloadPdf}>
                Télécharger le PDF
              </button>
              {createdContract.locataire_email?.trim() && (
                <Link to={fixedOptionTerms
                  ? `/contrats/${createdContract.id}?action=email`
                  : `/contrats?${new URLSearchParams({ q: createdContract.numero_contrat, email: createdContract.id })}`}>
                  Envoyer par email
                </Link>
              )}
              {fixedOptionTerms ? <Link to={`/contrats/${createdContract.id}`}>Voir le contrat</Link>
                : <Link to={`/contrats?${new URLSearchParams({ q: createdContract.numero_contrat })}`}>Voir dans la liste des contrats</Link>}
            </>
          )}
        </div>
        {createdContract && (
          <div className="note note--success" style={{ marginTop: 12 }}>
            Contrat {createdContract.numero_contrat} {isEdit ? "mis à jour" : "créé"}.
          </div>
        )}
      </div>

      <div className="card">
        <div className="preview-header">
          <div className="section-title">Prévisualisation (page 1)</div>
          {previewOverflowStatus && (
            <span className={`preview-status-chip preview-status-chip--${previewOverflowStatus.tone}`}>
              {previewOverflowStatus.message}
            </span>
          )}
        </div>
        <div className="preview-shell">
          {previewHtml ? (
            <DocumentPreviewFrame html={previewHtml} title="Prévisualisation contrat" />
          ) : (
            <div className="preview-placeholder">
              {!giteId
                ? "Sélectionnez un gîte pour activer la prévisualisation."
                : dateDebut && dateFin && !previewDatesValid
                  ? "La date de fin doit être postérieure à la date de début."
                  : previewLoading
                    ? "Prévisualisation en cours..."
                    : !dateDebut || !dateFin
                      ? "Prévisualisation disponible même sans dates (valeurs par défaut)."
                      : "Prévisualisation en cours..."}
            </div>
          )}
        </div>
        <div className="preview-meta">
          <span>
            {previewReady
              ? previewLoading
                ? "Mise à jour en cours..."
                : "Prévisualisation HTML mise à jour automatiquement."
              : !giteId
                ? "Prévisualisation inactive tant qu'aucun gîte n'est sélectionné."
                : "Prévisualisation inactive : dates invalides."}
          </span>
          {previewError && <span className="preview-error">{previewError}</span>}
        </div>
      </div>
    </div>
  );
};

export default ContratFormPage;

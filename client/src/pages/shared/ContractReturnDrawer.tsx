import { useBookingSourceOptions } from "../../utils/bookingSourceOptions";
import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import { dispatchBookingRequestsChanged } from "../../utils/bookingRequestsBadge";
import { getBookingSource } from "@contrats/shared";
import { createPortal } from "react-dom";
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import { apiFetch, buildApiUrl, isApiError } from "../../utils/api";
import { formatDate, formatEuro } from "../../utils/format";
import { computeReservationOptionsPreview, mergeReservationOptions } from "../../utils/reservationOptions";
import type { Contrat, ContratOptions, Reservation } from "../../utils/types";
import ReservationOptionsEditor from "./ReservationOptionsEditor";
import SignedDocumentLightbox from "./SignedDocumentLightbox";
import { toDateInputValue } from "./rentalForm";
import { reservationPaymentsHref } from "../../utils/reservationNavigation";
import { Link } from "react-router-dom";

type ContractReturnDrawerProps = {
  open: boolean;
  contract: Contrat | null;
  mode?: "return" | "signed-document";
  onClose: () => void;
  onUpdated: (updated: Contrat) => void;
};

const APP_SCROLL_LOCK_CLASS = "app-scroll-locked";

const ARRHES_PAYMENT_MODES = ["Chèque", "Virement", "Espèces", "Carte", "Versement plateforme", "Autre", "Stripe", "A définir"] as const;
const SIGNED_DOCUMENT_MAX_BYTES = 12 * 1024 * 1024;
const SIGNED_DOCUMENT_ALLOWED_MIME_TYPES = new Map<string, string>([
  ["application/pdf", ".pdf"],
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
]);
const SIGNED_DOCUMENT_ALLOWED_EXTENSIONS = new Map<string, string>([
  [".pdf", "application/pdf"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);

const todayInputValue = () => new Date().toISOString().slice(0, 10);

const getReservationContact = (reservation: Reservation, contract: Contrat) => ({
  adresse: reservation.adresse ?? contract.locataire_adresse,
  email: reservation.email ?? "",
  telephone: reservation.telephone ?? "",
});

const formatFileSize = (size: number) => {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} Ko`;
  return `${(size / (1024 * 1024)).toFixed(1)} Mo`;
};

const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Lecture du fichier impossible."));
        return;
      }
      resolve(reader.result);
    };
    reader.onerror = () => reject(new Error("Lecture du fichier impossible."));
    reader.readAsDataURL(file);
  });

const resolveSignedDocumentMimeType = (file: File) => {
  const fileType = file.type.trim().toLowerCase();
  if (SIGNED_DOCUMENT_ALLOWED_MIME_TYPES.has(fileType)) {
    return fileType;
  }
  const dotIndex = file.name.lastIndexOf(".");
  const extension = dotIndex >= 0 ? file.name.slice(dotIndex).toLowerCase() : "";
  return SIGNED_DOCUMENT_ALLOWED_EXTENSIONS.get(extension) ?? null;
};

type PendingSignedDocument = {
  filename: string;
  mimeType: string;
  data: string;
  size: number;
};

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

const ContractReturnDrawer = ({ open, contract, mode = "return", onClose, onUpdated }: ContractReturnDrawerProps) => {
  const bookingSources = useBookingSourceOptions();
  const documentOnly = mode === "signed-document";
  const titleId = useId();
  const firstFieldRef = useRef<HTMLInputElement | null>(null);
  const contactDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const contactEmailRef = useRef<HTMLInputElement | null>(null);
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [contact, setContact] = useState({ adresse: "", email: "", telephone: "" });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [linkingReservation, setLinkingReservation] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preparingSignedDocument, setPreparingSignedDocument] = useState(false);
  const [pendingSignedDocument, setPendingSignedDocument] = useState<PendingSignedDocument | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [signedDocumentLightboxOpen, setSignedDocumentLightboxOpen] = useState(false);
  const [contractReceived, setContractReceived] = useState(false);
  const [acceptExpired, setAcceptExpired] = useState(false);
  const [signedDocumentSaved, setSignedDocumentSaved] = useState(false);
  const pendingOption = Boolean(contract?.booking_request_id && !contract.reservation_id);
  const parisToday = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
  const optionExpired = pendingOption && toDateInputValue(contract?.arrhes_date_limite) < parisToday;
  const [receptionDate, setReceptionDate] = useState("");
  const [arrhesPaid, setArrhesPaid] = useState(false);
  const [arrhesDate, setArrhesDate] = useState("");
  const [arrhesPaymentMode, setArrhesPaymentMode] = useState("");
  const [adultCount, setAdultCount] = useState(1);
  const [childrenCount, setChildrenCount] = useState(0);
  const [reservationPaymentSource, setReservationPaymentSource] = useState("");
  const [internalComment, setInternalComment] = useState("");
  const [options, setOptions] = useState<ContratOptions>(mergeReservationOptions());

  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.classList.add(APP_SCROLL_LOCK_CLASS);
    document.documentElement.classList.add(APP_SCROLL_LOCK_CLASS);
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving && !preparingSignedDocument && !signedDocumentLightboxOpen) onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.classList.remove(APP_SCROLL_LOCK_CLASS);
      document.documentElement.classList.remove(APP_SCROLL_LOCK_CLASS);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose, open, preparingSignedDocument, saving, signedDocumentLightboxOpen]);

  useEffect(() => {
    if (!open || !contract) return;
    let active = true;
    const controller = new AbortController();

    setLoading(!documentOnly && Boolean(contract.reservation_id));
    setSaving(false);
    setLinkingReservation(false);
    setError(null);
    setPreparingSignedDocument(false);
    setPendingSignedDocument(null);
    setFileInputKey((current) => current + 1);
    setSignedDocumentLightboxOpen(false);
    setReservation(null);
    setContractReceived(contract.statut_reception_contrat === "recu");
    setAcceptExpired(false);
    setSignedDocumentSaved(Boolean(contract.signed_document_path));
    setReceptionDate(
      toDateInputValue(contract.date_reception_contrat) ||
        (contract.statut_reception_contrat === "recu" ? todayInputValue() : "")
    );
    setArrhesPaid(contract.statut_paiement_arrhes === "recu");
    setArrhesDate(
      toDateInputValue(contract.date_paiement_arrhes) ||
        (contract.statut_paiement_arrhes === "recu" ? todayInputValue() : "")
    );
    setArrhesPaymentMode(contract.mode_paiement_arrhes ?? "");
    setAdultCount(Math.max(0, Number(contract.nb_adultes ?? 1)));
    setChildrenCount(Math.max(0, Number(contract.nb_enfants_2_17 ?? 0)));
    setReservationPaymentSource("");
    setInternalComment(contract.commentaire_interne ?? "");
    setOptions(mergeReservationOptions(contract.options));

    if (documentOnly || !contract.reservation_id) {
      setLoading(false);
      return () => {
        active = false;
        controller.abort();
      };
    }

    apiFetch<Reservation>(`/reservations/${contract.reservation_id}`, { signal: controller.signal })
      .then((data) => {
        if (!active) return;
        setReservation(data);
        setContact(getReservationContact(data, contract));
        setReservationPaymentSource(getBookingSource(data));
        setOptions(mergeReservationOptions(data.options ?? contract.options));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Impossible de charger la réservation liée.");
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [contract, documentOnly, open]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => firstFieldRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [documentOnly, fileInputKey, open]);

  const optionPreview = useMemo(
    () =>
      computeReservationOptionsPreview(options, {
        nights: Math.max(0, Number(reservation?.nb_nuits ?? contract?.nb_nuits ?? 0)),
        gite: contract?.gite ?? null,
      }),
    [contract?.gite, contract?.nb_nuits, options, reservation?.nb_nuits]
  );

  const handleSignedDocumentSelection = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      setPendingSignedDocument(null);
      return;
    }

    const mimeType = resolveSignedDocumentMimeType(file);
    if (!mimeType) {
      setPendingSignedDocument(null);
      setFileInputKey((current) => current + 1);
      setError("Format non pris en charge. Utilisez un PDF, JPG, PNG ou WEBP.");
      return;
    }

    if (file.size > SIGNED_DOCUMENT_MAX_BYTES) {
      setPendingSignedDocument(null);
      setFileInputKey((current) => current + 1);
      setError(`Le document signé dépasse ${Math.round(SIGNED_DOCUMENT_MAX_BYTES / (1024 * 1024))} Mo.`);
      return;
    }

    setPreparingSignedDocument(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const separatorIndex = dataUrl.indexOf(",");
      const data = separatorIndex >= 0 ? dataUrl.slice(separatorIndex + 1) : dataUrl;
      setPendingSignedDocument({
        filename: file.name,
        mimeType,
        data,
        size: file.size,
      });
      setError(null);
    } catch (err) {
      setPendingSignedDocument(null);
      setFileInputKey((current) => current + 1);
      setError(err instanceof Error ? err.message : "Impossible de préparer le document signé.");
    } finally {
      setPreparingSignedDocument(false);
    }
  };

  const submit = async (confirm = false) => {
    if (!contract || (documentOnly && !pendingSignedDocument)) return;
    const initialContact = reservation ? getReservationContact(reservation, contract) : null;
    const contactChanges: Partial<typeof contact> = {};
    if (!documentOnly && initialContact) {
      for (const field of ["adresse", "email", "telephone"] as const) {
        if (contact[field].trim() !== initialContact[field].trim()) {
          contactChanges[field] = contact[field].trim();
        }
      }
    }
    if (contactChanges.email !== undefined && contactEmailRef.current?.validity.typeMismatch) {
      if (contactDetailsRef.current) contactDetailsRef.current.open = true;
      contactEmailRef.current.reportValidity();
      return;
    }
    setSaving(true);
    try {
      let updated = contract;
      if (!documentOnly) {
        updated = await apiFetch<Contrat>(`/contracts/${contract.id}/return-processing`, {
          method: "PATCH",
          json: {
            nb_adultes: adultCount,
            nb_enfants_2_17: childrenCount,
            statut_reception_contrat: contractReceived ? "recu" : "non_recu",
            date_reception_contrat: contractReceived ? receptionDate || null : null,
            ...(!reservation?.payments_managed ? {
              statut_paiement_arrhes: arrhesPaid ? "recu" : "non_recu",
              date_paiement_arrhes: arrhesPaid ? arrhesDate || null : null,
              mode_paiement_arrhes: arrhesPaid ? arrhesPaymentMode || null : null,
            } : {}),
            commentaire_interne: internalComment,
            reservation: {
              booking_source: reservationPaymentSource || undefined,
              options,
              contact: Object.keys(contactChanges).length ? contactChanges : undefined,
            },
          },
        });
      }
      if (pendingSignedDocument) {
        const documentUpdated = await apiFetch<Contrat>(`/contracts/${contract.id}/signed-document`, {
          method: "POST",
          json: pendingSignedDocument,
        });
        updated = { ...updated, ...documentUpdated };
        setSignedDocumentSaved(true);
        setPendingSignedDocument(null);
      }
      if (confirm) {
        updated = await apiFetch<Contrat>(`/contracts/${contract.id}/confirm-option`, {
          method: "POST",
          json: { accept_expired: acceptExpired },
        });
        dispatchBookingRequestsChanged();
      }
      setError(null);
      setPendingSignedDocument(null);
      setFileInputKey((current) => current + 1);
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(
        isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : documentOnly
              ? "Impossible d'enregistrer le document signé."
              : "Impossible d'enregistrer le retour du contrat."
      );
    } finally {
      setSaving(false);
    }
  };

  const createAndLinkReservation = async () => {
    if (!contract) return;
    setLinkingReservation(true);
    try {
      const updated = await apiFetch<Contrat>(`/contracts/${contract.id}/create-linked-reservation`, {
        method: "POST",
      });
      setError(null);
      onUpdated(updated);
    } catch (err) {
      setError(
        isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Impossible de créer la réservation liée."
      );
    } finally {
      setLinkingReservation(false);
    }
  };

  if (!open || !contract || typeof document === "undefined") return null;

  const hasReservation = Boolean(contract.reservation_id);
  const signedDocumentUrl = contract.signed_document_path
    ? buildApiUrl(
        `/contracts/${contract.id}/signed-document?v=${encodeURIComponent(
          String(contract.signed_document_uploaded_at ?? contract.date_derniere_modif ?? "")
        )}`
      )
    : null;

  return createPortal(
    <>
      <SignedDocumentLightbox
        open={signedDocumentLightboxOpen && Boolean(signedDocumentUrl)}
        title={`Contrat signe ${contract.numero_contrat}`}
        url={signedDocumentUrl ?? ""}
        filename={contract.signed_document_filename ?? null}
        mimeType={contract.signed_document_mime_type ?? null}
        onClose={() => setSignedDocumentLightboxOpen(false)}
      />
      <div
        className="contract-return-drawer-backdrop"
        role="presentation"
        onClick={() => !saving && !preparingSignedDocument && onClose()}
      >
        <section
          className="contract-return-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(event) => event.stopPropagation()}
        >
        <div className="contract-return-drawer__header">
          <div>
            <p className="contract-return-drawer__eyebrow">{documentOnly ? "Contrat signé" : "Traitement du retour"}</p>
            <h2 id={titleId}>
              Contrat {contract.numero_contrat}
              <HelpPopover
                label="Retour du contrat"
                documentationHref={helpDocumentation(
                  "docs/booking-payments.md",
                  "demandes-confirmées-après-retour-du-contrat",
                )}
              >
                {documentOnly
                  ? "Ajoutez le contrat signé, scanné ou photographié, même après validation du retour."
                  : "Le contrat envoyé reste figé. Les modifications ci-dessous mettent à jour le suivi du retour et la réservation liée."}
              </HelpPopover>
            </h2>
            <div className="contract-return-drawer__summary">
              <span>{contract.locataire_nom}</span>
              <span>{contract.gite?.nom ?? "Gîte non renseigné"}</span>
              <span>
                {formatDate(contract.date_debut)} - {formatDate(contract.date_fin)}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="contract-return-drawer__close"
            onClick={onClose}
            disabled={saving || linkingReservation || preparingSignedDocument}
            aria-label="Fermer"
          >
            <CloseIcon />
          </button>
        </div>

        <div className={`contract-return-drawer__body${documentOnly ? " contract-return-drawer__body--document" : ""}`}>
          {error ? <div className="note note--error">{error}</div> : null}

          {!documentOnly ? <>
          <section className="contract-return-drawer__section">
            <div className="contract-return-drawer__section-head">
              <strong>Retour courrier</strong>
            </div>
            <div className="contract-return-drawer__grid">
              <div className="field contract-return-drawer__toggle-field">
                <span>{pendingOption ? "Contrat signé reçu" : "Contrat reçu"}</span>
                <label className="switch">
                  <input
                    ref={firstFieldRef}
                    type="checkbox"
                    aria-label={pendingOption ? "Contrat signé reçu" : "Contrat reçu"}
                    checked={contractReceived}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setContractReceived(checked);
                      if (checked && !receptionDate) setReceptionDate(todayInputValue());
                    }}
                  />
                  <span className="slider" />
                </label>
              </div>

              <label className="field">
                Date de réception
                <input
                  type="date"
                  value={receptionDate}
                  disabled={!contractReceived}
                  onChange={(event) => setReceptionDate(event.target.value)}
                />
              </label>

              <div className="field contract-return-drawer__toggle-field">
                <span>Arrhes reçues</span>
                <label className="switch">
                  <input
                    type="checkbox"
                    aria-label="Arrhes reçues"
                    checked={arrhesPaid}
                    disabled={reservation?.payments_managed || loading}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setArrhesPaid(checked);
                      if (checked && !arrhesDate) setArrhesDate(todayInputValue());
                    }}
                  />
                  <span className="slider" />
                </label>
              </div>

              <label className="field">
                Date de paiement
                <input
                  type="date"
                  value={arrhesDate}
                  disabled={!arrhesPaid || reservation?.payments_managed || loading}
                  onChange={(event) => setArrhesDate(event.target.value)}
                />
              </label>

              <label className="field">
                Mode de paiement des arrhes
                <select
                  value={arrhesPaymentMode}
                  disabled={!arrhesPaid || reservation?.payments_managed || loading}
                  onChange={(event) => setArrhesPaymentMode(event.target.value)}
                >
                  <option value="">À renseigner</option>
                  {ARRHES_PAYMENT_MODES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>

              {contract.reservation_id ? <Link to={reservationPaymentsHref(contract.reservation_id, contract.date_debut)} onClick={onClose}>Voir les règlements dans le listing ↗</Link> : null}
              <div className="contract-return-drawer__amount-card">
                <span>Montant des arrhes prévues</span>
                <strong>{formatEuro(contract.arrhes_montant)}</strong>
              </div>
            </div>
          </section>

          {reservation ? (
            <details key={contract.id} ref={contactDetailsRef} className="contract-return-drawer__section contract-return-drawer__contact">
              <summary>Coordonnées du locataire</summary>
              <div className="contract-return-drawer__grid">
                <label className="field contract-return-drawer__contact-address">
                  Adresse postale
                  <textarea
                    value={contact.adresse}
                    autoComplete="street-address"
                    rows={2}
                    maxLength={500}
                    disabled={saving}
                    onChange={(event) => setContact({ ...contact, adresse: event.target.value })}
                  />
                </label>
                <label className="field">
                  Adresse e-mail
                  <input
                    ref={contactEmailRef}
                    type="email"
                    autoComplete="email"
                    value={contact.email}
                    maxLength={254}
                    disabled={saving}
                    onChange={(event) => setContact({ ...contact, email: event.target.value })}
                  />
                </label>
                <label className="field">
                  Téléphone
                  <input
                    type="tel"
                    autoComplete="tel"
                    value={contact.telephone}
                    maxLength={100}
                    disabled={saving}
                    onChange={(event) => setContact({ ...contact, telephone: event.target.value })}
                  />
                </label>
              </div>
            </details>
          ) : null}

          <section className="contract-return-drawer__section">
            <div className="contract-return-drawer__section-head">
              <strong>{pendingOption ? "Séjour en option" : "Réservation actuelle"}</strong>
              <span>
                {pendingOption
                  ? (optionExpired ? "Option expirée depuis le " + formatDate(contract.arrhes_date_limite) : "Dates bloquées jusqu’au " + formatDate(contract.arrhes_date_limite))
                  : hasReservation
                    ? "Les options ci-dessous alimentent le calcul de la réservation."
                    : "Aucune réservation liée à ce contrat."}
              </span>
            </div>

            <div className="contract-return-drawer__grid contract-return-drawer__grid--compact">
              <label className="field">
                Adultes
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={adultCount}
                  onChange={(event) => setAdultCount(Math.max(0, Number(event.target.value) || 0))}
                />
              </label>
              <label className="field">
                Enfants 2-17 ans
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={childrenCount}
                  onChange={(event) => setChildrenCount(Math.max(0, Number(event.target.value) || 0))}
                />
              </label>
            </div>

            {hasReservation ? (
              <>
                {loading ? <div className="note">Chargement de la réservation liée...</div> : null}
                <div className="contract-return-drawer__grid contract-return-drawer__grid--compact">
                  <label className="field">
                    Origine de la réservation
                    <select
                      value={reservationPaymentSource}
                      onChange={(event) => setReservationPaymentSource(event.target.value)}
                    >
                      <option value="">À renseigner</option>
                      {bookingSources.options(reservationPaymentSource).map(({ key, label }) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="contract-return-drawer__amount-card contract-return-drawer__amount-card--soft">
                    <span>Options recalculées</span>
                    <strong>{formatEuro(optionPreview.total)}</strong>
                    <small>{optionPreview.label || "Aucune option sélectionnée"}</small>
                  </div>
                </div>

                <ReservationOptionsEditor
                  options={options}
                  preview={optionPreview}
                  gite={contract.gite ?? null}
                  guestCount={adultCount}
                  layout="compact"
                  onChange={setOptions}
                />
              </>
            ) : pendingOption ? null : (
              <div className="contract-return-drawer__empty-state">
                <p>Liez une réservation pour renseigner les coordonnées du locataire.</p>
                <button
                  type="button"
                  className="table-action table-action--neutral contract-return-drawer__link-btn"
                  onClick={createAndLinkReservation}
                  disabled={saving || linkingReservation}
                >
                  {linkingReservation ? "Création..." : "Créer et lier la réservation"}
                </button>
              </div>
            )}
          </section>

          </> : null}

          <section className="contract-return-drawer__section">
            <div className="contract-return-drawer__section-head">
              <strong>Document signé</strong>
              <span>PDF, JPG, PNG ou WEBP, 12 Mo maximum.</span>
            </div>
            <div className="contract-return-drawer__signed-document">
              {signedDocumentUrl ? (
                <div className="note note--success">
                  Document enregistré :
                  {" "}
                  <button
                    type="button"
                    className="contract-return-drawer__signed-document-link"
                    onClick={() => setSignedDocumentLightboxOpen(true)}
                  >
                    {contract.signed_document_filename ?? "Consulter"}
                  </button>
                  {contract.signed_document_uploaded_at ? ` (${formatDate(contract.signed_document_uploaded_at)})` : ""}
                  {typeof contract.signed_document_size === "number"
                    ? ` - ${formatFileSize(contract.signed_document_size)}`
                    : ""}
                </div>
              ) : (
                <div className="note">Aucun document signé enregistré pour le moment.</div>
              )}

              <label className="field">
                {signedDocumentUrl ? "Remplacer le document signé" : "Ajouter le document signé"}
                <input
                  key={fileInputKey}
                  ref={documentOnly ? firstFieldRef : undefined}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                  disabled={saving || preparingSignedDocument}
                  onChange={(event) => void handleSignedDocumentSelection(event)}
                />
              </label>

              {pendingSignedDocument ? (
                <div className="contract-return-drawer__signed-document-pending">
                  <span>
                    Nouveau fichier prêt : {pendingSignedDocument.filename} ({formatFileSize(pendingSignedDocument.size)})
                  </span>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setPendingSignedDocument(null);
                      setFileInputKey((current) => current + 1);
                    }}
                    disabled={saving || preparingSignedDocument}
                  >
                    Retirer
                  </button>
                </div>
              ) : null}

              {preparingSignedDocument ? <div className="note">Préparation du document…</div> : null}
            </div>
          </section>

          {!documentOnly && optionExpired ? (
            <label className="field contract-return-drawer__section">
              <span>Retour après échéance</span>
              <span className="contract-option-late-return">
                <input type="checkbox" checked={acceptExpired} disabled={saving}
                  onChange={(event) => setAcceptExpired(event.target.checked)} />
                Vérifier de nouveau les disponibilités et confirmer si les dates sont libres.
              </span>
            </label>
          ) : null}

          {!documentOnly ? <section className="contract-return-drawer__section">
            <div className="contract-return-drawer__section-head">
              <strong>Notes internes</strong>
              <span>Visible seulement en gestion.</span>
            </div>
            <label className="field">
              Notes
              <textarea
                className="contract-return-drawer__textarea"
                value={internalComment}
                onChange={(event) => setInternalComment(event.target.value)}
                rows={5}
              />
            </label>
          </section> : null}
        </div>

        <div className="contract-return-drawer__footer">
          <button
            type="button"
            className="secondary"
            onClick={onClose}
            disabled={saving || preparingSignedDocument}
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={saving || loading || linkingReservation || preparingSignedDocument || (documentOnly && !pendingSignedDocument)}
          >
            {saving ? "Enregistrement..." : documentOnly ? "Enregistrer le document" : "Enregistrer"}
          </button>
          {!documentOnly && pendingOption ? (
            <button
              type="button"
              onClick={() => void submit(true)}
              disabled={saving || preparingSignedDocument || (optionExpired && !acceptExpired)
                || !(contractReceived || signedDocumentSaved || pendingSignedDocument)
                || (contract.arrhes_montant > 0 && !arrhesPaid)}
            >
              Confirmer et prévenir le voyageur
            </button>
          ) : null}
        </div>
        </section>
      </div>
    </>,
    document.body
  );
};

export default ContractReturnDrawer;

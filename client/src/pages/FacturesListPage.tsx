import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import ActionMenu, { type ActionMenuItem } from "./shared/ActionMenu";
import { apiFetch, isAbortError } from "../utils/api";
import { canCurrentUserWritePage } from "../utils/auth";
import type { Facture, Gite } from "../utils/types";
import { invoiceDisplayNumber, invoiceLifecycleLabel } from "../utils/invoiceLifecycle";
import { formatDate, formatEuro } from "../utils/format";
import {
  buildDocumentEmailDraft,
  buildDocumentEmailTemplateSettings,
  type BuildDocumentEmailDraftParams,
  type DocumentEmailDeliveryMode,
  type DocumentEmailTextSettings,
  type DocumentEmailTemplateSettings,
} from "../utils/documentEmail";
import DocumentEmailComposerDialog from "./shared/DocumentEmailComposerDialog";
import InvoicePaymentDialog from "./shared/InvoicePaymentDialog";
import { useDebouncedValue } from "./shared/useDebouncedValue";
import SandboxWorkshopEntry from "./shared/SandboxWorkshopEntry";

type EmailComposerState = {
  factureId: string;
  numeroFacture: string;
  recipient: string;
  subject: string;
  body: string;
  deliveryMode: DocumentEmailDeliveryMode;
  draftParams: BuildDocumentEmailDraftParams;
  templateSettings: DocumentEmailTemplateSettings;
  autoSubject: string;
  autoBody: string;
};

const FacturesListPage = () => {
  const [factures, setFactures] = useState<Facture[]>([]);
  const [gites, setGites] = useState<Gite[]>([]);
  const [q, setQ] = useState("");
  const [giteId, setGiteId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusUpdating, setStatusUpdating] = useState<Record<string, boolean>>(
    {},
  );
  const [emailSending, setEmailSending] = useState<Record<string, boolean>>({});
  const [emailComposer, setEmailComposer] = useState<EmailComposerState | null>(
    null,
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [paymentDialog, setPaymentDialog] = useState<{ invoice: Facture; undo: boolean } | null>(null);
  const canWrite = canCurrentUserWritePage("invoices");
  const canWritePayment = canWrite && canCurrentUserWritePage("reservations");

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (giteId) params.set("giteId", giteId);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return params.toString();
  }, [q, giteId, from, to]);
  const debouncedQueryString = useDebouncedValue(queryString, 250);

  useEffect(() => {
    const controller = new AbortController();

    apiFetch<Gite[]>("/gites", { signal: controller.signal })
      .then((gitesData) => {
        setError(null);
        setGites(gitesData);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setError(
          err instanceof Error
            ? err.message
            : "Erreur lors du chargement des gîtes.",
        );
        setNotice(null);
      });

    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);

    apiFetch<Facture[]>(
      `/invoices${debouncedQueryString ? `?${debouncedQueryString}` : ""}`,
      {
        signal: controller.signal,
      },
    )
      .then((facturesData) => {
        setError(null);
        setFactures(facturesData);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setError(
          err instanceof Error
            ? err.message
            : "Erreur lors du chargement des factures.",
        );
        setNotice(null);
      });

    return () => {
      controller.abort();
    };
  }, [debouncedQueryString]);

  const togglePayment = async (facture: Facture) => {
    const nextStatus =
      facture.statut_paiement === "reglee" ? "non_reglee" : "reglee";
    if (facture.split_stay && (nextStatus === "reglee" || facture.reservation_payment)) {
      setPaymentDialog({ invoice: facture, undo: nextStatus === "non_reglee" });
      return;
    }
    setStatusUpdating((prev) => ({ ...prev, [facture.id]: true }));
    try {
      const updated = await apiFetch<Facture>(
        `/invoices/${facture.id}/payment`,
        {
          method: "PATCH",
          json: { statut_paiement: nextStatus },
        },
      );
      setError(null);
      setNotice(null);
      setFactures((prev) =>
        prev.map((item) => (item.id === facture.id ? updated : item)),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setStatusUpdating((prev) => {
        const next = { ...prev };
        delete next[facture.id];
        return next;
      });
    }
  };

  const openEmailComposer = async (facture: Facture) => {
    if (!facture.locataire_email) return;
    try {
      const documentUrl = new URL(
        `/api/invoices/${facture.id}/pdf`,
        window.location.origin,
      ).toString();
      const emailTextSettings = await apiFetch<DocumentEmailTextSettings>(
        "/settings/document-email-texts",
      );
      const templateSettings = buildDocumentEmailTemplateSettings(
        emailTextSettings,
      );
      const draftParams: BuildDocumentEmailDraftParams = {
        recipient: facture.locataire_email,
        documentType: "facture",
        documentNumber: facture.numero_facture,
        documentUrl,
        locataireNom: facture.locataire_nom,
        giteNom: facture.gite?.nom,
        giteNameWithPreposition: facture.gite?.nom_avec_preposition,
        giteAddressLine1: facture.gite?.adresse_ligne1,
        giteAddressLine2: facture.gite?.adresse_ligne2,
        ownerPhoneNumbers: facture.gite?.telephones,
        deliveryMode: "attachment",
      };
      const draft = buildDocumentEmailDraft(draftParams, templateSettings);
      setError(null);
      setEmailComposer({
        factureId: facture.id,
        numeroFacture: facture.numero_facture,
        recipient: draft.recipient ?? facture.locataire_email,
        subject: draft.subject,
        body: draft.body,
        deliveryMode: draftParams.deliveryMode ?? "attachment",
        draftParams,
        templateSettings,
        autoSubject: draft.subject,
        autoBody: draft.body,
      });
    } catch (err) {
      setError((err as Error).message);
      setNotice(null);
    }
  };

  const sendEmail = async () => {
    if (!emailComposer) return;
    setEmailSending((prev) => ({ ...prev, [emailComposer.factureId]: true }));
    try {
      const updated = await apiFetch<Facture>(
        `/invoices/${emailComposer.factureId}/send-email`,
        {
          method: "POST",
          json: {
            recipient: emailComposer.recipient,
            subject: emailComposer.subject,
            body: emailComposer.body,
            deliveryMode: emailComposer.deliveryMode,
          },
        },
      );
      setError(null);
      setNotice(
        `Facture ${emailComposer.numeroFacture} envoyée à ${updated.locataire_email}.`,
      );
      setEmailComposer(null);
      setFactures((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (err) {
      setNotice(null);
      setError((err as Error).message);
    } finally {
      setEmailSending((prev) => {
        const next = { ...prev };
        if (emailComposer) delete next[emailComposer.factureId];
        return next;
      });
    }
  };

  const remove = async (facture: Facture) => {
    const confirmed = window.confirm(
      `Supprimer le brouillon de ${facture.locataire_nom} ?`,
    );
    if (!confirmed) return;
    setDeletingId(facture.id);
    try {
      await apiFetch(`/invoices/${facture.id}`, { method: "DELETE" });
      setFactures((prev) => prev.filter((item) => item.id !== facture.id));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div>
      {paymentDialog && (
        <InvoicePaymentDialog
          invoice={paymentDialog.invoice}
          undo={paymentDialog.undo}
          onClose={() => setPaymentDialog(null)}
          onSaved={(updated) => {
            setFactures((current) => current.map((item) => item.id === updated.id ? updated : item));
            setPaymentDialog(null);
            setError(null);
            setNotice(paymentDialog.undo
              ? "La saisie du règlement a été annulée sur la réservation."
              : "Le règlement a été ajouté à la réservation.");
          }}
        />
      )}
      <DocumentEmailComposerDialog
        open={Boolean(emailComposer)}
        title={
          emailComposer
            ? `Email de la facture ${emailComposer.numeroFacture}`
            : "Email facture"
        }
        recipient={emailComposer?.recipient ?? ""}
        subject={emailComposer?.subject ?? ""}
        body={emailComposer?.body ?? ""}
        deliveryMode={emailComposer?.deliveryMode ?? "attachment"}
        sending={Boolean(
          emailComposer && emailSending[emailComposer.factureId],
        )}
        onClose={() => setEmailComposer(null)}
        onRecipientChange={(value) =>
          setEmailComposer((prev) =>
            prev ? { ...prev, recipient: value } : prev,
          )
        }
        onSubjectChange={(value) =>
          setEmailComposer((prev) =>
            prev ? { ...prev, subject: value } : prev,
          )
        }
        onBodyChange={(value) =>
          setEmailComposer((prev) => (prev ? { ...prev, body: value } : prev))
        }
        onDeliveryModeChange={(value) =>
          setEmailComposer((prev) => {
            if (!prev) return prev;
            const nextDraftParams = { ...prev.draftParams, deliveryMode: value };
            const nextDraft = buildDocumentEmailDraft(
              nextDraftParams,
              prev.templateSettings,
            );
            return {
              ...prev,
              deliveryMode: value,
              draftParams: nextDraftParams,
              subject:
                prev.subject === prev.autoSubject
                  ? nextDraft.subject
                  : prev.subject,
              body: prev.body === prev.autoBody ? nextDraft.body : prev.body,
              autoSubject: nextDraft.subject,
              autoBody: nextDraft.body,
            };
          })
        }
        onSubmit={sendEmail}
      />
      <SandboxWorkshopEntry />
      <div className="card">
        <div className="section-title">Recherche</div>
        {error && <div className="note">{error}</div>}
        {notice && <div className="note note--success">{notice}</div>}
        <div className="grid-2">
          <label className="field">
            Client / N° facture
            <input value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <label className="field">
            Gîte
            <select value={giteId} onChange={(e) => setGiteId(e.target.value)}>
              <option value="">Tous</option>
              {gites.map((gite) => (
                <option key={gite.id} value={gite.id}>
                  {gite.nom}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Date début (à partir de)
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="field">
            Date début (jusqu'à)
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="card">
        <div className="contracts-header">
          <div className="section-title">Factures</div>
          <Link
            className="contracts-add contracts-add--invoice"
            to="/factures/nouvelle"
            aria-label="Créer une facture"
          >
            <span className="contracts-add__icon" aria-hidden="true">
              +
            </span>
          </Link>
        </div>
        <div className="invoice-list__table-scroll" role="region" aria-label="Tableau des factures" tabIndex={0}>
          <table className="table invoice-list__table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Dates</th>
                <th>Gîte</th>
                <th>Client</th>
                <th>Total</th>
                <th>Envoyée le</th>
                <th>Réglée</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {factures.map((facture) => {
                const totalMontant =
                  Number(facture.solde_montant ?? 0) +
                  Number(facture.arrhes_montant ?? 0);
                const remaining = facture.lifecycle_status === "draft" ? facture.fiscal_issues?.length : undefined;
                const editable = facture.lifecycle_status === "draft" && facture.document_kind !== "credit_note";
                const paid = facture.statut_paiement === "reglee";
                const canRecordPayment = facture.split_stay &&
                  facture.lifecycle_status === "issued" &&
                  Boolean(facture.reservation_id) &&
                  totalMontant > 0 &&
                  !facture.credit_notes?.some((note) => note.lifecycle_status === "issued");
                const changesReservation = facture.split_stay && (!paid || facture.reservation_payment);
                return (
                  <tr key={facture.id}>
                    <td>
                      <Link to={`/factures/${facture.id}`}>{invoiceDisplayNumber(facture)}</Link>
                      <br />
                      {facture.document_kind === "credit_note" ? "Avoir · " : ""}
                      {invoiceLifecycleLabel(facture)}
                      {remaining !== undefined && (
                        <div className="field-hint">
                          {remaining === 0
                            ? "Aucun point fiscal à compléter"
                            : `${remaining} point${remaining > 1 ? "s" : ""} à compléter`}
                        </div>
                      )}
                    </td>
                    <td>
                      {facture.reservation_items?.length >= 2
                        ? `${facture.reservation_items.length} réservations`
                        : <>{formatDate(facture.date_debut)} - {formatDate(facture.date_fin)}</>}
                    </td>
                    <td>
                      {facture.reservation_items?.length >= 2
                        ? `${new Set(facture.reservation_items.map((item) => item.gite_id)).size} gîtes`
                        : facture.gite?.nom ?? ""}
                    </td>
                    <td>{facture.locataire_nom}</td>
                    <td>{formatEuro(totalMontant)}</td>
                    <td>
                      {facture.date_envoi_email
                        ? formatDate(facture.date_envoi_email)
                        : "—"}
                    </td>
                    <td>
                      <div className="switch-group switch-group--table">
                        <label className="switch">
                          <input
                            type="checkbox"
                            aria-label={`Facture ${invoiceDisplayNumber(facture)} réglée`}
                            checked={paid}
                            disabled={!canWrite || Boolean(statusUpdating[facture.id]) ||
                              Boolean(facture.split_stay && !canRecordPayment && !facture.reservation_payment) ||
                              Boolean(changesReservation && !canWritePayment)}
                            onChange={() => togglePayment(facture)}
                          />
                          <span className="slider" />
                        </label>
                        <span>
                          {paid ? "Oui" : "Non"}
                        </span>
                      </div>
                      {facture.reservation_payment ? (
                        <div className="field-hint">
                          {facture.reservation_payment.method}
                          {facture.reservation_payment.paid_on && ` · ${formatDate(facture.reservation_payment.paid_on)}`}
                        </div>
                      ) : canWritePayment && paid && canRecordPayment ? (
                        <button
                          type="button"
                          className="table-action table-action--neutral invoice-payment-action"
                          onClick={() => setPaymentDialog({ invoice: facture, undo: false })}
                          disabled={Boolean(statusUpdating[facture.id])}
                        >
                          Enregistrer le règlement
                        </button>
                      ) : null}
                    </td>
                    <td className="table-actions-cell">
                      <div className="table-actions">
                        {editable && (
                          <Link
                            className="table-action table-action--neutral"
                            to={`/factures/${facture.id}/edition`}
                          >
                            Modifier
                          </Link>
                        )}
                        <Link
                          className="table-action table-action--neutral"
                          to={`/factures/${facture.id}`}
                        >
                          Détails
                        </Link>
                        <ActionMenu
                          ariaLabel={`Actions pour la facture ${invoiceDisplayNumber(facture)}`}
                          context={invoiceDisplayNumber(facture)}
                          items={[
                            { id: "email", label: emailSending[facture.id] ? "Envoi en cours…" : "Envoyer par email", icon: "email", onSelect: () => { void openEmailComposer(facture); }, disabled: facture.lifecycle_status === "draft" || !facture.locataire_email || Boolean(emailSending[facture.id]), description: facture.lifecycle_status === "draft" ? "Validez le brouillon avant envoi" : !facture.locataire_email ? "Email du client non renseigné" : undefined },
                            ...(facture.lifecycle_status === "draft" ? [{ id: "delete", label: "Supprimer le brouillon", icon: "trash", danger: true, separatorBefore: true, onSelect: () => { void remove(facture); }, disabled: deletingId === facture.id } satisfies ActionMenuItem] : []),
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default FacturesListPage;

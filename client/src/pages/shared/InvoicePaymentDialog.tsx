import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { RESERVATION_MANUAL_PAYMENT_METHODS } from "@contrats/shared";
import { apiFetch, formatApiErrorMessage } from "../../utils/api";
import { formatEuro } from "../../utils/format";
import type { Facture } from "../../utils/types";
import "./InvoicePaymentDialog.css";

export default function InvoicePaymentDialog({
  invoice,
  undo,
  onClose,
  onSaved,
}: {
  invoice: Facture;
  undo: boolean;
  onClose: () => void;
  onSaved: (invoice: Facture) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [method, setMethod] = useState("");
  const [paidOn, setPaidOn] = useState(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Paris",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || (!undo && (!method || !paidOn))) return;
    setBusy(true);
    setError("");
    try {
      const updated = await apiFetch<Facture>(
        `/invoices/${invoice.id}/payment`,
        {
          method: "PATCH",
          json: undo
            ? {
                statut_paiement: "non_reglee",
                expected_payment_id: invoice.reservation_payment?.id,
              }
            : {
                statut_paiement: "reglee",
                payment: { method, paid_on: paidOn },
              },
        },
      );
      onSaved(updated);
    } catch (err) {
      setError(
        formatApiErrorMessage(err, "Impossible de mettre à jour le règlement."),
      );
      setBusy(false);
    }
  };
  const amount = undo
    ? (invoice.reservation_payment?.amount_cents ?? 0) / 100
    : invoice.solde_montant || invoice.arrhes_montant;

  return createPortal(
    <dialog
      ref={dialog}
      className="invoice-payment-dialog"
      aria-labelledby="invoice-payment-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <h2 id="invoice-payment-title">
          {undo ? "Annuler la saisie du règlement" : "Enregistrer le règlement"}
          <HelpPopover
            label="Règlement de la facture"
            documentationHref={helpDocumentation(
              "README.md",
              "journal-dencaissements-et-message-212",
            )}
          >
            Utilisez cette action si le règlement manque dans la réservation.
          </HelpPopover>
        </h2>
        <p>
          {invoice.locataire_nom} · {invoice.numero_facture}
        </p>
        <p>
          {undo ? (
            <>
              Le règlement de <strong>{formatEuro(amount)}</strong> sera retiré
              des encaissements de la réservation.
            </>
          ) : (
            <>
              <strong>{formatEuro(amount)}</strong> seront ajoutés aux
              encaissements de la réservation.
            </>
          )}
        </p>
        {!undo && (
          <>
            <label className="field">
              Moyen de paiement
              <select
                required
                autoFocus
                value={method}
                disabled={busy}
                onChange={(event) => setMethod(event.target.value)}
              >
                <option value="">Choisir un moyen de paiement</option>
                {RESERVATION_MANUAL_PAYMENT_METHODS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Date d’encaissement
              <input
                type="date"
                required
                value={paidOn}
                disabled={busy}
                onChange={(event) => setPaidOn(event.target.value)}
              />
            </label>
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="secondary"
            onClick={onClose}
            disabled={busy}
            autoFocus={undo}
          >
            {undo ? "Conserver le règlement" : "Annuler"}
          </button>
          <button
            type="submit"
            disabled={busy || (!undo && (!method || !paidOn))}
          >
            {undo ? "Annuler la saisie" : "Enregistrer"}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

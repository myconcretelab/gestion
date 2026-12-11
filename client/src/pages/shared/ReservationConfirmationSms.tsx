import { useEffect, useState } from "react";
import { reservationAmountToCollect } from "@contrats/shared";
import { apiFetch } from "../../utils/api";
import { canCurrentUserAccessPage } from "../../utils/auth";
import { computeReservationOptionsPreview, mergeReservationOptions } from "../../utils/reservationOptions";
import type { Gite, Reservation } from "../../utils/types";
import {
  buildReservationConfirmationSms,
  DEFAULT_QUICK_RESERVATION_SMS_SNIPPETS,
  formatQuickReservationOptionSmsSummary,
  type QuickReservationSmsSettings,
} from "./quickReservation";
import { reservationEditFees, reservationEditNights, type ReservationEditDraft } from "./reservationEditDraft";

export default function ReservationConfirmationSms({ draft, reservation, gite, disabled }: {
  draft: ReservationEditDraft;
  reservation: Reservation | null;
  gite: Gite;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [snippets, setSnippets] = useState(DEFAULT_QUICK_RESERVATION_SMS_SNIPPETS);
  const [selection, setSelection] = useState<string[]>([]);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    if (!open || !canCurrentUserAccessPage("settings")) return;
    const controller = new AbortController();
    void apiFetch<QuickReservationSmsSettings>("/settings/sms-texts", { signal: controller.signal }).then(({ texts }) => {
      if (!controller.signal.aborted && texts?.length) setSnippets(texts);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [open]);

  const nights = Math.max(0, reservationEditNights(draft));
  const options = mergeReservationOptions(draft.options);
  const optionsPreview = computeReservationOptionsPreview(options, { nights, gite });
  const fees = reservationEditFees(draft, reservation, gite);
  const optionSummary = formatQuickReservationOptionSmsSummary({ options, optionsPreview });
  const computedTotal = reservationAmountToCollect({
    ...draft,
    nb_nuits: nights,
    remise_montant: reservation?.remise_montant ?? 0,
    frais_optionnels_montant: fees.amount,
  });
  const { smsText, smsHref } = buildReservationConfirmationSms({
    draft,
    gite,
    dateSummary: { startIso: draft.date_entree, exitIso: draft.date_sortie, nights },
    nightly: draft.prix_par_nuit,
    baseTotal: draft.prix_total,
    computedTotal,
    optionSummary,
    activeOptionSmsCount: [
      options.menage, options.draps, options.linge_toilette, options.depart_tardif, options.chiens,
    ].filter(option => option.enabled).length,
    smsSnippets: snippets,
    smsSelection: selection,
  });
  return (
    <details className="reservation-dialog__section reservation-confirmation-sms" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>SMS de confirmation</summary>
      {open && (
        <fieldset className="reservation-dialog__fieldset" disabled={disabled}>
          <div className="reservation-confirmation-sms__snippets">
            {snippets.map((snippet) => (
              <label className="reservation-dialog__check" key={snippet.id}>
                <input type="checkbox" checked={selection.includes(snippet.id)} onChange={(event) => {
                  const { checked } = event.target;
                  setCopyStatus("");
                  setSelection((values) => checked ? [...values, snippet.id] : values.filter((id) => id !== snippet.id));
                }} />
                {snippet.title}
              </label>
            ))}
          </div>
          <label className="field">
            Aperçu du SMS
            <textarea rows={5} readOnly value={smsText} />
          </label>
          <div className="reservation-confirmation-sms__actions">
            <button type="button" className="secondary" disabled={!smsText} onClick={async () => {
              try {
                await navigator.clipboard.writeText(smsText);
                setCopyStatus("SMS copié.");
              } catch {
                setCopyStatus("Copie indisponible. Vous pouvez sélectionner le texte dans l’aperçu.");
              }
            }}>Copier le SMS</button>
            {smsHref && !disabled && <a className="secondary" href={smsHref}>Ouvrir la messagerie</a>}
          </div>
          {(!smsHref || copyStatus) && <p className="field-hint" role="status">{copyStatus || "Renseignez le téléphone et les dates du séjour pour envoyer le SMS."}</p>}
        </fieldset>
      )}
    </details>
  );
}

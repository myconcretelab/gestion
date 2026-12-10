import { useEffect, useRef, useState } from "react";
import {
  AUTOMATIC_PAYMENT_PLATFORMS,
  calculateOtaPrice,
  getBookingSource,
  isReservationPaymentTracking,
  OTA_OPTION_KEYS,
  type OtaPriceInput,
  type OtaPricingContext,
  type ReservationPaymentTracking,
} from "@contrats/shared";
import { apiFetch, isApiError } from "../../utils/api";
import { canCurrentUserWritePage } from "../../utils/auth";
import { formatEuro } from "../../utils/format";
import { mergeReservationOptions } from "../../utils/reservationOptions";
import type { Reservation } from "../../utils/types";
import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import { type ReservationEditDraft } from "./reservationEditDraft";

const isPlatform = (source: string, reservation: Reservation) =>
  (AUTOMATIC_PAYMENT_PLATFORMS as readonly string[]).includes(source) ||
  (isReservationPaymentTracking(reservation.payment_tracking) &&
    reservation.payment_tracking.platform?.source === source);

function displayCommission(context: OtaPricingContext, reservation: Reservation) {
  const tracking = reservation.payment_tracking;
  const recorded = isReservationPaymentTracking(tracking)
    ? tracking.entries.flatMap((entry) =>
        entry.ota?.channel === context.source &&
        entry.ota.category === "accommodation" &&
        !entry.voided_at &&
        entry.origin !== "platform"
          ? [entry.ota]
          : [],
      )
    : [];
  const grossCents = recorded.reduce((sum, entry) => sum + entry.grossCents, 0);
  const netCents = recorded.reduce((sum, entry) => sum + entry.netCents, 0);
  if (
    recorded.length &&
    ((context.storedPriceBasis !== "net" && grossCents === context.amountCents) ||
      (context.storedPriceBasis !== "gross" && netCents === context.amountCents))
  ) {
    return {
      grossCents,
      feeCents: grossCents - netCents,
      netCents,
      description: "D’après les règlements",
    };
  }
  const saved = context.saved;
  if (saved)
    return {
      ...saved,
      description:
        saved.feeSource === "manual"
          ? "Montant saisi"
          : saved.percent === undefined
            ? "Enregistrée"
            : `${saved.percent.toLocaleString("fr-FR")} % · Enregistrée`,
    };
  if (context.storedPriceBasis !== "gross" && context.storedPriceBasis !== "net") return null;
  if (context.rule.percent === undefined || reservation.options?.tourist_tax?.settings.included)
    return null;

  try {
    const optionAmounts = new Map(
      context.options
        .filter((option) => option.included)
        .map((option) => [option.key, option.amountCents]),
    );
    return {
      ...calculateOtaPrice(
        {
          basis: context.storedPriceBasis,
          amountCents: context.amountCents,
          included: Object.fromEntries(
            OTA_OPTION_KEYS.map((key) => [key, optionAmounts.get(key) ?? 0]),
          ) as OtaPriceInput["included"],
        },
        context.rule,
      ),
      description: `${context.rule.percent.toLocaleString("fr-FR")} % · Estimée`,
    };
  } catch {
    return null;
  }
}

export type ReservationCommissionActions = {
  onBusyChange: (busy: boolean) => void;
  onTrackingUpdated: (tracking: ReservationPaymentTracking) => void;
  onOpenPayments: () => void;
};

export default function ReservationCommissionRows({
  reservation,
  draft,
  editable,
  onBusyChange,
  onTrackingUpdated,
  onOpenPayments,
  onNetPriceBasis,
}: ReservationCommissionActions & {
  reservation: Reservation;
  draft: ReservationEditDraft;
  editable: boolean;
  onNetPriceBasis: (isNet: boolean) => void;
}) {
  const savedSource = getBookingSource(reservation);
  const platformSaved = isPlatform(savedSource, reservation);
  const path = `/reservations/${encodeURIComponent(reservation.id)}/payments/pricing`;
  const [context, setContext] = useState<OtaPricingContext | null>(null);
  const [editing, setEditing] = useState(false);
  const [percent, setPercent] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [stale, setStale] = useState(false);
  const [retry, setRetry] = useState(0);
  const saving = useRef(false);

  useEffect(() => {
    setContext(null);
    setEditing(false);
    setError("");
    setNotice("");
    setStale(false);
    if (!platformSaved) return;
    const controller = new AbortController();
    apiFetch<OtaPricingContext>(path, { signal: controller.signal })
      .then(setContext)
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : "Impossible de charger la commission.");
      });
    return () => controller.abort();
  }, [path, platformSaved, savedSource, reservation.updatedAt, retry]);

  useEffect(() => {
    onNetPriceBasis(context?.storedPriceBasis === "net" && context.source === draft.booking_source);
  }, [context, draft.booking_source, onNetPriceBasis]);

  if (!isPlatform(draft.booking_source, reservation)) return null;

  const sameDatesAndChannel =
    draft.booking_source === savedSource &&
    draft.date_entree === reservation.date_entree.slice(0, 10) &&
    draft.date_sortie === reservation.date_sortie.slice(0, 10);
  const priceIsCurrent =
    sameDatesAndChannel &&
    draft.prix_total === reservation.prix_total &&
    JSON.stringify(draft.options) === JSON.stringify(mergeReservationOptions(reservation.options));
  const rule = context?.rule;
  const referenceDate = context?.rateReferenceDate;
  const commission = priceIsCurrent && context ? displayCommission(context, reservation) : null;
  const grouped = Boolean(
    context &&
    context.amountCents !==
      Math.round((reservation.prix_total - (reservation.remise_montant ?? 0)) * 100),
  );
  const canAddRate = Boolean(
    sameDatesAndChannel && context?.canAddCommissionRate && canCurrentUserWritePage("settings"),
  );

  const saveRate = async () => {
    if (!context || !canAddRate || !editable || saving.current) return;
    const text = percent.trim().replace(",", ".");
    const value = Number(text);
    if (
      !/^\d{1,2}(\.\d{1,2})?$/.test(text) ||
      value > 99.99 ||
      !effectiveFrom ||
      (referenceDate && effectiveFrom > referenceDate)
    ) {
      setError("Saisissez un taux entre 0 et 99,99 % et une date d’effet applicable au séjour.");
      return;
    }
    saving.current = true;
    onBusyChange(true);
    setError("");
    try {
      const { pricing, tracking } = await apiFetch<{
        pricing: OtaPricingContext;
        tracking: ReservationPaymentTracking;
      }>(`${path}/commission-rate`, {
        method: "POST",
        json: { revision: context.revision, percent: value, effectiveFrom },
      });
      setContext(pricing);
      setEditing(false);
      setNotice(`Taux enregistré dans les paramètres de ${pricing.source}.`);
      onTrackingUpdated(tracking);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer le taux.");
      setStale(isApiError(reason) && reason.status === 409);
    } finally {
      saving.current = false;
      onBusyChange(false);
    }
  };

  const rateLabel = rule?.percent !== undefined ? `${rule.percent.toLocaleString("fr-FR")} %` : "";
  const addRateButton =
    canAddRate && !editing ? (
      <button
        type="button"
        className="link-button reservation-price__edit"
        disabled={!editable}
        onClick={() => {
          setEffectiveFrom(referenceDate ?? reservation.date_entree.slice(0, 10));
          setPercent("");
          setError("");
          setEditing(true);
        }}
      >
        Définir un taux
      </button>
    ) : null;

  return (
    <>
      {commission ? (
        <tr className="reservation-price__commission reservation-price__commission-start">
          <th scope="row" colSpan={2}>
            Brut plateforme{grouped ? " · groupe" : ""}
          </th>
          <td className="reservation-price__amount">{formatEuro(commission.grossCents / 100)}</td>
        </tr>
      ) : null}
      <tr className="reservation-price__commission">
        <th scope="row">
          Commission {draft.booking_source}
          {grouped ? " · groupe" : ""}
        </th>
        <td className="reservation-price__calculation">
          {!sameDatesAndChannel ? (
            "À calculer après enregistrement"
          ) : commission ? (
            commission.description
          ) : !context ? (
            error ? (
              <button
                type="button"
                className="link-button reservation-price__edit"
                onClick={() => setRetry((current) => current + 1)}
              >
                Réessayer
              </button>
            ) : (
              "Chargement…"
            )
          ) : rule?.percent === undefined ? (
            context.canAddCommissionRate ? (
              "Taux non défini pour ce séjour"
            ) : (
              "Date de réservation OTA à préciser"
            )
          ) : !priceIsCurrent ? (
            "À recalculer après enregistrement"
          ) : (
            <button
              type="button"
              className="link-button reservation-price__edit"
              onClick={onOpenPayments}
            >
              {rateLabel} · Brut ou net à préciser
            </button>
          )}
          {commission && addRateButton ? <div>{addRateButton}</div> : null}
        </td>
        <td className="reservation-price__amount">
          {commission ? formatEuro(-commission.feeCents / 100 || 0) : (addRateButton ?? "—")}
        </td>
      </tr>
      {commission ? (
        <tr className="reservation-price__commission">
          <th scope="row" colSpan={2}>
            Net plateforme{grouped ? " · groupe" : ""}
          </th>
          <td className="reservation-price__amount">
            <strong>{formatEuro(commission.netCents / 100)}</strong>
          </td>
        </tr>
      ) : null}
      {editing && canAddRate ? (
        <tr className="reservation-price__commission">
          <td colSpan={3}>
            <div
              className="reservation-price__commission-editor"
              role="group"
              aria-label={`Taux de commission ${draft.booking_source}`}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
                event.preventDefault();
                void saveRate();
              }}
            >
              <div className="reservation-dialog__section-title">
                <strong>Commission du canal</strong>
                <HelpPopover
                  label="Commission du canal"
                  documentationHref={helpDocumentation("docs/ota-pricing.md")}
                >
                  Le taux est enregistré dans les paramètres de ce canal. Il s’applique à
                  partir de la date choisie. Les commissions déjà enregistrées sont
                  conservées.
                </HelpPopover>
              </div>
              <div className="reservation-price__commission-fields">
                <label className="field">
                  Taux (%)
                  <input
                    type="text"
                    inputMode="decimal"
                    autoFocus
                    value={percent}
                    disabled={!editable}
                    onChange={(event) => setPercent(event.target.value)}
                  />
                </label>
                <label className="field">
                  Date d’effet
                  <input
                    type="date"
                    value={effectiveFrom}
                    max={context?.rateReferenceDate}
                    disabled={!editable}
                    onChange={(event) => setEffectiveFrom(event.target.value)}
                  />
                </label>
              </div>
              <div className="actions">
                <button type="button" disabled={!editable || stale} onClick={() => void saveRate()}>
                  Enregistrer le taux
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={!editable}
                  onClick={() => {
                    setEditing(false);
                    setError("");
                  }}
                >
                  Annuler
                </button>
                {stale ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={!editable}
                    onClick={() => setRetry((current) => current + 1)}
                  >
                    Recharger
                  </button>
                ) : null}
              </div>
            </div>
          </td>
        </tr>
      ) : null}
      {error || notice ? (
        <tr className="reservation-price__commission">
          <td colSpan={3} role={error ? "alert" : "status"}>
            {error || notice}
          </td>
        </tr>
      ) : null}
    </>
  );
}

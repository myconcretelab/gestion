import { useRef, useState } from "react";
import {
  reservationAmountToCollect,
  reservationIncludedOptionCents,
  reservationTouristTax,
} from "@contrats/shared";
import { formatEuro } from "../../utils/format";
import type { getReservationPaymentSummary } from "../../utils/reservationPaymentSummary";
import { getGiteNightlyPriceSuggestions } from "../../utils/seasonalReservationPricing";
import type { Gite, Reservation } from "../../utils/types";
import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import ReservationCommissionRows, {
  type ReservationCommissionActions,
} from "./ReservationCommissionRows";
import TouristTaxStayEditor from "./TouristTaxStayEditor";
import {
  reservationEditFees,
  reservationEditNights,
  type ReservationEditDraft,
} from "./reservationEditDraft";

export type ReservationPricePayment = Pick<
  ReturnType<typeof getReservationPaymentSummary>,
  "received" | "remaining" | "review"
>;

function PriceAmount({
  id,
  label,
  amount,
  editable,
  onChange,
}: {
  id?: string;
  label: string;
  amount: number;
  editable: boolean;
  onChange: (value: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!editable) return <span>{formatEuro(amount)}</span>;
  return editing ? (
    <input
      id={id}
      type="number"
      min={0}
      step={0.01}
      autoFocus
      aria-label={label}
      value={amount}
      onFocus={(event) => event.target.select()}
      onChange={(event) => onChange(Number(event.target.value))}
      onBlur={() => setEditing(false)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.blur();
        requestAnimationFrame(() => trigger.current?.focus());
      }}
    />
  ) : (
    <button
      ref={trigger}
      id={id}
      type="button"
      className="link-button reservation-price__edit"
      onClick={() => setEditing(true)}
      aria-label={`${label} · ${formatEuro(amount)}`}
    >
      {formatEuro(amount)}
    </button>
  );
}

export default function ReservationPriceBreakdown({
  reservation,
  draft,
  gite,
  editable,
  priceFieldId,
  onOpenOptions,
  payment,
  onOpenPayments,
  commissionActions,
  onChange,
}: {
  reservation: Reservation | null;
  draft: ReservationEditDraft;
  gite: Gite | null;
  editable: boolean;
  priceFieldId: string;
  onOpenOptions: () => void;
  payment: ReservationPricePayment | null;
  onOpenPayments?: () => void;
  commissionActions: ReservationCommissionActions;
  onChange: (patch: Partial<ReservationEditDraft>) => void;
}) {
  const [netPriceBasis, setNetPriceBasis] = useState(false);
  const nights = Math.max(0, reservationEditNights(draft));
  const discount = reservation?.remise_montant ?? 0;
  const fees = reservationEditFees(draft, reservation, gite);
  const price = {
    ...draft,
    nb_nuits: nights,
    remise_montant: discount,
    frais_optionnels_montant: fees.amount,
  };
  const tax = reservationTouristTax(price);
  const taxCollected = tax?.host_amount ?? 0;
  const total = reservationAmountToCollect(price);
  const formattedPaidAmount = formatEuro(payment?.received ?? 0);
  const balance = payment ? payment.remaining : Math.max(0, total);
  const priceChanged = reservation && total !== reservationAmountToCollect(reservation);
  const balanceLabel = payment?.review
    ? "Solde à vérifier"
    : priceChanged
      ? "Solde enregistré"
      : "Solde à payer";
  const subtotal = Math.round((total - fees.amount) * 100) / 100;
  const accommodation = Math.round((subtotal - taxCollected + discount) * 100) / 100;
  const priceIncludesTax = Boolean(
    tax?.included && (tax.collector === "host" || tax.collector === "platform"),
  );
  const showEnteredPrice = priceIncludesTax || accommodation !== draft.prix_total;
  const roundedRate =
    Math.round(nights * draft.prix_par_nuit * 100) !== Math.round(draft.prix_total * 100);
  const nightlyRates = editable ? getGiteNightlyPriceSuggestions(gite) : [];
  const priceAmount = (
    <PriceAmount
      id={priceFieldId}
      label="Modifier le prix de l’hébergement"
      amount={draft.prix_total}
      editable={editable}
      onChange={(prix_total) => onChange({ prix_total })}
    />
  );
  const taxDetail =
    tax?.collector === "platform"
      ? `${formatEuro(tax.amount)} collectés par ${tax.platform || "la plateforme"}`
      : tax?.collector === "not_applicable"
        ? "Non applicable"
        : tax?.collector === "unknown"
          ? "Collecteur à préciser"
          : tax
            ? `${tax.taxable_adults} pers. × ${nights} n. × ${formatEuro(tax.unit_amount)}`
            : "Aucun barème appliqué";

  return (
    <section className="reservation-dialog__section reservation-price">
      <div className="reservation-dialog__section-title">
        <h3>Prix du séjour</h3>
        <HelpPopover
          label="Prix du séjour"
          documentationHref={helpDocumentation("docs/ota-pricing.md")}
        >
          Modifie le prix par nuit ou le prix saisi pour recalculer l’autre montant. La taxe
          collectée par une plateforme est indiquée pour information. Les options déjà
          incluses dans le prix ne sont pas ajoutées une seconde fois. Le net plateforme
          correspond à son versement, hors taxe et suppléments à encaisser sur place.
          Le solde reprend l’onglet Règlements et s’actualise après l’enregistrement du séjour.
        </HelpPopover>
      </div>
      <table className="table reservation-price__table" aria-label="Décompte du prix du séjour">
        <tbody>
          <tr>
            <th scope="row">{netPriceBasis ? "Hébergement saisi en net" : "Hébergement"}</th>
            <td className="reservation-price__calculation">
              <span>
                {roundedRate ? "≈ " : ""}
                {nights} {nights === 1 ? "nuit" : "nuits"} ×{" "}
                <PriceAmount
                  label="Modifier le prix par nuit"
                  amount={draft.prix_par_nuit}
                  editable={editable}
                  onChange={(prix_par_nuit) => onChange({ prix_par_nuit })}
                />
              </span>
              {showEnteredPrice ? <small>Prix saisi {priceAmount}</small> : null}
            </td>
            <td className="reservation-price__amount">
              {showEnteredPrice ? formatEuro(accommodation) : priceAmount}
            </td>
          </tr>
          {discount > 0 ? (
            <tr>
              <th scope="row">Remise</th>
              <td />
              <td className="reservation-price__amount">{formatEuro(-discount)}</td>
            </tr>
          ) : null}
          <tr>
            <th scope="row">Taxe de séjour</th>
            <td className="reservation-price__calculation">{taxDetail}</td>
            <td className="reservation-price__amount">{formatEuro(taxCollected)}</td>
          </tr>
          <tr className="reservation-price__subtotal">
            <th scope="row" colSpan={2}>
              Sous-total
            </th>
            <td className="reservation-price__amount">{formatEuro(subtotal)}</td>
          </tr>
          <tr>
            <th scope="row" colSpan={2}>
              Options en supplément
            </th>
            <td className="reservation-price__amount">
              <button
                type="button"
                className="link-button reservation-price__edit"
                onClick={onOpenOptions}
                aria-label={`Ouvrir les options en supplément · ${formatEuro(fees.amount)}`}
              >
                {formatEuro(fees.amount)} <span aria-hidden="true">›</span>
              </button>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr className="reservation-price__total">
            <th scope="row" colSpan={2}>
              {netPriceBasis ? "Total saisi (base nette)" : "Total du séjour"}
            </th>
            <td className="reservation-price__amount">{formatEuro(total)}</td>
          </tr>
          <tr className="reservation-price__paid">
            <th scope="row" colSpan={2}>
              Déjà réglé
            </th>
            <td className="reservation-price__amount">
              <button
                type="button"
                className="link-button reservation-price__edit"
                disabled={!onOpenPayments}
                onClick={onOpenPayments}
                aria-label={`Déjà réglé · ${formattedPaidAmount} · Ouvrir les règlements`}
              >
                {formattedPaidAmount} <span aria-hidden="true">›</span>
              </button>
            </td>
          </tr>
          <tr className="reservation-price__balance" data-due={balance !== null && balance > 0}>
            <th scope="row" colSpan={2}>{balanceLabel}</th>
            <td className="reservation-price__amount">
              {balance === null ? (
                <span className="reservation-price__balance-status">Non renseigné</span>
              ) : (
                <strong className="reservation-price__balance-value">{formatEuro(balance)}</strong>
              )}
            </td>
          </tr>
          {reservation && <ReservationCommissionRows
            key={reservation.id}
            reservation={reservation}
            draft={draft}
            editable={editable}
            onNetPriceBasis={setNetPriceBasis}
            {...commissionActions}
          />}
        </tfoot>
      </table>
      {nightlyRates.length > 0 && (
        <div className="reservation-price__rates" role="group" aria-label="Tarifs du gîte">
          <span>Tarifs du gîte</span>
          {nightlyRates.map((price) => (
            <button type="button" className="secondary" key={price}
              aria-pressed={!roundedRate && draft.prix_par_nuit === price}
              onClick={() => onChange({ prix_par_nuit: price })}>
              {formatEuro(price)} / nuit
            </button>
          ))}
        </div>
      )}
      {editable && (draft.options.tourist_tax || gite?.taxe_sejour_config) ? (
        <details className="reservation-price__tax">
          <summary>Modifier la taxe de séjour</summary>
          <TouristTaxStayEditor
            source={draft.booking_source}
            value={draft.options.tourist_tax}
            settings={gite?.taxe_sejour_config}
            nights={nights}
            adults={draft.nb_adultes}
            children={draft.nb_enfants_2_17}
            accommodation={
              draft.prix_total -
              discount -
              reservationIncludedOptionCents(
                draft.options,
                Math.round((draft.prix_total - discount) * 100),
              ) /
                100
            }
            start={draft.date_entree}
            onChange={(tourist_tax) => onChange({ options: { ...draft.options, tourist_tax } })}
          />
        </details>
      ) : null}
    </section>
  );
}

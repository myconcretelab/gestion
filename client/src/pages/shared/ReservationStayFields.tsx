import { type RefObject } from "react";
import { DayPicker } from "@daypicker/react";
import { fr } from "@daypicker/react/locale";
import "@daypicker/react/style.css";
import { useBookingSourceOptions } from "../../utils/bookingSourceOptions";
import { formatEuro } from "../../utils/format";
import { computeReservationOptionsPreview } from "../../utils/reservationOptions";
import type { Gite, Reservation } from "../../utils/types";
import HelpPopover from "./HelpPopover";
import ReservationOptionsEditor from "./ReservationOptionsEditor";
import TouristTaxStayEditor from "./TouristTaxStayEditor";
import {
  reservationEditFees,
  reservationEditNights,
  type ReservationEditDraft,
} from "./reservationEditDraft";

export type DateField = "date_entree" | "date_sortie";
export type SummaryField =
  | DateField
  | "hote_nom"
  | "gite_id"
  | "nb_adultes"
  | "nb_enfants_2_17"
  | "booking_source"
  | "prix_total";
const dateFields = [
  ["date_entree", "Arrivée"],
  ["date_sortie", "Départ"],
] as const;

export default function ReservationStayFields({
  reservation,
  draft,
  gite,
  gites,
  showAmounts,
  disabled,
  fieldId,
  update,
  datePicker,
  datePopover,
  onCloseDatePicker,
}: {
  reservation: Reservation;
  draft: ReservationEditDraft;
  gite: Gite | null;
  gites: Gite[];
  showAmounts: boolean;
  disabled: boolean;
  fieldId: (field: SummaryField) => string;
  update: (patch: Partial<ReservationEditDraft>) => void;
  datePicker: DateField | null;
  datePopover: RefObject<HTMLDivElement>;
  onCloseDatePicker: () => void;
}) {
  const bookingSources = useBookingSourceOptions();
  const nights = reservationEditNights(draft);
  const preview = computeReservationOptionsPreview(draft.options, { nights, gite });
  const fees = reservationEditFees(draft, reservation, gite);

  return (
    <fieldset className="reservation-dialog__fieldset" disabled={disabled}>
      <section className="reservation-dialog__section">
        <h3>Séjour et coordonnées</h3>
        <div className="reservation-dialog__fields">
          <label className="field">
            Gîte
            <select
              id={fieldId("gite_id")}
              aria-label="Gîte"
              value={draft.gite_id}
              onChange={(event) => update({ gite_id: event.target.value })}
            >
              {!gite ? (
                <option value={draft.gite_id}>
                  {reservation.gite?.nom ?? reservation.placeholder?.label ?? "Gîte non renseigné"}
                </option>
              ) : null}
              {gites.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.nom}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Nom de l’hôte
            <input
              id={fieldId("hote_nom")}
              required
              value={draft.hote_nom}
              onChange={(event) => update({ hote_nom: event.target.value })}
            />
          </label>
          <label className="field">
            Téléphone
            <input
              type="tel"
              value={draft.telephone}
              onChange={(event) => update({ telephone: event.target.value })}
            />
          </label>
          <label className="field">
            Email
            <input
              type="email"
              value={draft.email}
              onChange={(event) => update({ email: event.target.value })}
            />
          </label>
          {dateFields.map(([field, label]) => (
            <div
              className="reservation-dialog__date"
              key={field}
              ref={datePicker === field ? datePopover : undefined}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || datePicker !== field) return;
                event.preventDefault();
                event.stopPropagation();
                onCloseDatePicker();
                document.getElementById(fieldId(field))?.focus();
              }}
            >
              <label className="field">
                {label}
                <input
                  id={fieldId(field)}
                  type="date"
                  required
                  value={draft[field]}
                  onChange={(event) => update({ [field]: event.target.value })}
                />
              </label>
              {datePicker === field ? (
                <div
                  className="reservation-dialog__date-picker"
                  role="group"
                  aria-label={`Choisir la date · ${label}`}
                >
                  <DayPicker
                    mode="single"
                    required={false}
                    locale={fr}
                    autoFocus
                    selected={draft[field] ? new Date(`${draft[field]}T12:00:00`) : undefined}
                    defaultMonth={draft[field] ? new Date(`${draft[field]}T12:00:00`) : undefined}
                    onSelect={(day) => {
                      if (!day) return;
                      update({
                        [field]: `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`,
                      });
                      onCloseDatePicker();
                      document.getElementById(fieldId(field))?.focus();
                    }}
                  />
                </div>
              ) : null}
            </div>
          ))}
          <label className="field">
            Adultes
            <input
              id={fieldId("nb_adultes")}
              type="number"
              min={0}
              step={1}
              required
              value={draft.nb_adultes}
              onChange={(event) => update({ nb_adultes: Number(event.target.value) })}
            />
          </label>
          <label className="field">
            Enfants de 2 à 17 ans
            <input
              id={fieldId("nb_enfants_2_17")}
              type="number"
              min={0}
              step={1}
              required
              value={draft.nb_enfants_2_17}
              onChange={(event) =>
                update({
                  nb_enfants_2_17: Number(event.target.value),
                })
              }
            />
          </label>
          <label className="field">
            Origine de la réservation
            <select
              id={fieldId("booking_source")}
              aria-label="Origine de la réservation"
              value={draft.booking_source}
              onChange={(event) => update({ booking_source: event.target.value })}
            >
              {!bookingSources.includes(draft.booking_source) ? (
                <option>{draft.booking_source}</option>
              ) : null}
              {bookingSources.map((source) => (
                <option key={source}>{source}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Lien Airbnb
            <input
              type="url"
              value={draft.airbnb_url}
              onChange={(event) => update({ airbnb_url: event.target.value })}
            />
          </label>
        </div>
        <p className="field-hint">
          {Math.max(0, nights)} nuit{nights > 1 ? "s" : ""}
        </p>
      </section>
      {showAmounts ? (
        <>
          <section className="reservation-dialog__section">
            <div className="reservation-dialog__section-title">
              <h3>Tarif du séjour</h3>
              <HelpPopover label="Tarif du séjour">
                Modifier le prix par nuit recalcule le prix de l’hébergement. Modifier le prix de
                l’hébergement recalcule le prix moyen par nuit.
              </HelpPopover>
            </div>
            <div className="reservation-dialog__fields">
              <label className="field">
                Prix par nuit (€)
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  required
                  value={draft.prix_par_nuit}
                  onChange={(event) =>
                    update({
                      prix_par_nuit: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label className="field">
                Prix de l’hébergement (€)
                <input
                  id={fieldId("prix_total")}
                  type="number"
                  min={0}
                  step={0.01}
                  required
                  value={draft.prix_total}
                  onChange={(event) =>
                    update({
                      prix_total: Number(event.target.value),
                    })
                  }
                />
              </label>
            </div>
            <p className="field-hint">Options en supplément · {formatEuro(fees.amount)}</p>
          </section>
          <section className="reservation-dialog__section">
            <h3>Options du séjour</h3>
            <ReservationOptionsEditor
              options={draft.options}
              preview={preview}
              gite={gite}
              guestCount={draft.nb_adultes}
              layout="drawer"
              onChange={(options) => update({ options, feesChanged: true })}
            />
            <div className="reservation-dialog__fields">
              <label className="field">
                Options complémentaires — libellé
                <input
                  value={draft.additionalFeesLabel}
                  onChange={(event) =>
                    update({
                      additionalFeesLabel: event.target.value,
                      feesChanged: true,
                    })
                  }
                />
              </label>
              <label className="field">
                Options complémentaires — montant (€)
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  value={draft.additionalFeesAmount}
                  onChange={(event) =>
                    update({
                      additionalFeesAmount: Number(event.target.value),
                      feesChanged: true,
                    })
                  }
                />
              </label>
            </div>
            <TouristTaxStayEditor
              source={draft.booking_source}
              value={draft.options.tourist_tax}
              settings={gite?.taxe_sejour_config}
              nights={nights}
              adults={draft.nb_adultes}
              children={draft.nb_enfants_2_17}
              accommodation={draft.prix_total}
              start={draft.date_entree}
              onChange={(tourist_tax) =>
                update({
                  options: { ...draft.options, tourist_tax },
                })
              }
            />
          </section>
        </>
      ) : null}
      <section className="reservation-dialog__section">
        <h3>Conditions du séjour</h3>
        {(
          [
            ["regle_animaux_acceptes", "Animaux acceptés"],
            ["regle_bois_premiere_flambee", "Bois fourni pour la première flambée"],
            ["regle_tiers_personnes_info", "Informer avant d’accueillir des personnes supplémentaires"],
          ] as const
        ).map(([key, label]) => (
          <label className="reservation-dialog__check" key={key}>
            <input
              type="checkbox"
              checked={Boolean(draft.options[key])}
              onChange={(event) =>
                update({
                  options: {
                    ...draft.options,
                    [key]: event.target.checked,
                  },
                })
              }
            />
            {label}
          </label>
        ))}
      </section>
      <section className="reservation-dialog__section">
        <label className="field">
          Notes
          <textarea
            rows={3}
            value={draft.commentaire}
            onChange={(event) => update({ commentaire: event.target.value })}
          />
        </label>
      </section>
    </fieldset>
  );
}

import { useEffect, useState } from "react";
import { getBookingSource, hasIcalToVerifyMarker, type ReservationListFilter } from "@contrats/shared";
import { apiFetch } from "../utils/api";
import { useBookingSourceOptions } from "../utils/bookingSourceOptions";
import { formatDate } from "../utils/format";
import { RECENT_IMPORTS_CHANGED_EVENT } from "../utils/recentImportsBadge";
import { reservationsFilterHref } from "../utils/reservationNavigation";
import { RESERVATIONS_CHANGED_EVENT } from "../utils/reservationUpdates";
import type { Reservation } from "../utils/types";
import HelpPopover from "./shared/HelpPopover";
import ReservationFilterLinks from "./shared/ReservationFilterLinks";
import ReservationLink from "./shared/ReservationLink";
import "./reservationFollowUp.css";

const filterDetails = {
  recent: {
    title: "Imports des dernières 24 heures",
    help: "Le filtre utilise la date d’import par iCal, Pump ou Booked. Les changements de dates Airbnb apparaissent dans le centre de notifications.",
    empty: "Aucune réservation importée dans les dernières 24 heures.",
  },
  "needs-review": {
    title: "Séjours à vérifier",
    help: "Cette liste rassemble les séjours signalés, quelle que soit leur date. Ouvrez la fiche pour marquer un séjour comme vérifié.",
    empty: "Aucun séjour à vérifier.",
  },
  unassigned: {
    title: "Séjours sans hébergement",
    help: "Ouvrez la fiche d’un séjour pour l’attribuer à un hébergement.",
    empty: "Aucun séjour sans hébergement.",
  },
};

export default function ReservationFollowUpList({ filter }: { filter: ReservationListFilter }) {
  const bookingSources = useBookingSourceOptions();
  const { title, help, empty } = filterDetails[filter];
  const [reservations, setReservations] = useState<Reservation[]>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    window.scrollTo(0, 0);
    const reload = () => setRevision((value) => value + 1);
    window.addEventListener(RESERVATIONS_CHANGED_EVENT, reload);
    window.addEventListener(RECENT_IMPORTS_CHANGED_EVENT, reload);
    return () => {
      window.removeEventListener(RESERVATIONS_CHANGED_EVENT, reload);
      window.removeEventListener(RECENT_IMPORTS_CHANGED_EVENT, reload);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setError(undefined);
    void apiFetch<Reservation[]>(reservationsFilterHref(filter), { signal: controller.signal })
      .then((rows) => { if (!controller.signal.aborted) setReservations(rows); })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Impossible de charger les réservations.");
      });
    return () => controller.abort();
  }, [filter, revision]);

  return (
    <section className="card reservation-follow-up" aria-labelledby="reservation-follow-up-title">
      <ReservationFilterLinks activeFilter={filter} />
      <h1 className="section-title reservation-follow-up__heading" id="reservation-follow-up-title">
        {title}
        <HelpPopover label={title}>{help}</HelpPopover>
      </h1>
      {error && <p className="note" role="alert">
        {error}{" "}
        <button className="secondary" type="button" onClick={() => setRevision((value) => value + 1)}>Réessayer</button>
      </p>}
      {!reservations && !error && <p role="status">Chargement des réservations…</p>}
      {reservations?.length === 0 && !error && <p role="status">{empty}</p>}
      {reservations && reservations.length > 0 && (
        <ul className="reservation-follow-up__list">
          {reservations.map((reservation) => (
            <li className="reservation-follow-up__row" key={reservation.id}>
              <div>
                <ReservationLink reservationId={reservation.id}>{reservation.hote_nom.trim() || "Voyageur non renseigné"}</ReservationLink>
                <p>{reservation.gite?.nom ?? reservation.placeholder?.label ?? "Sans hébergement"} · {bookingSources.label(getBookingSource(reservation))}</p>
              </div>
              <div>
                <time dateTime={reservation.date_entree.slice(0, 10)}>{formatDate(reservation.date_entree)}</time>
                {" → "}
                <time dateTime={reservation.date_sortie.slice(0, 10)}>{formatDate(reservation.date_sortie)}</time>
              </div>
              {filter !== "needs-review" && hasIcalToVerifyMarker(reservation.commentaire) && (
                <span className="reservations-current-pill reservations-current-pill--to-verify">À vérifier</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

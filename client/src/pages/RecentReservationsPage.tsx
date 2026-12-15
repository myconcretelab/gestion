import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getBookingSource, hasIcalToVerifyMarker } from "@contrats/shared";
import { apiFetch } from "../utils/api";
import { useBookingSourceOptions } from "../utils/bookingSourceOptions";
import { formatDate } from "../utils/format";
import { RECENT_IMPORTED_RESERVATIONS_CREATED_EVENT, RECENT_RESERVATIONS_HREF } from "../utils/recentImportsBadge";
import { RESERVATIONS_CHANGED_EVENT } from "../utils/reservationUpdates";
import type { Reservation } from "../utils/types";
import HelpPopover from "./shared/HelpPopover";
import ReservationLink from "./shared/ReservationLink";
import "./recentReservations.css";

export default function RecentReservationsPage() {
  const bookingSources = useBookingSourceOptions();
  const [reservations, setReservations] = useState<Reservation[]>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const reload = () => setRevision((value) => value + 1);
    window.addEventListener(RESERVATIONS_CHANGED_EVENT, reload);
    window.addEventListener(RECENT_IMPORTED_RESERVATIONS_CREATED_EVENT, reload);
    return () => {
      window.removeEventListener(RESERVATIONS_CHANGED_EVENT, reload);
      window.removeEventListener(RECENT_IMPORTED_RESERVATIONS_CREATED_EVENT, reload);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setError(undefined);
    void apiFetch<Reservation[]>(RECENT_RESERVATIONS_HREF, { signal: controller.signal })
      .then((rows) => { if (!controller.signal.aborted) setReservations(rows); })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Impossible de charger les imports récents.");
      });
    return () => controller.abort();
  }, [revision]);

  return (
    <section className="card recent-reservations" aria-labelledby="recent-reservations-title">
      <header className="recent-reservations__heading">
        <h1 className="section-title" id="recent-reservations-title">
          Imports des dernières 24 heures
          <HelpPopover label="Imports récents">
            Le filtre utilise la date d’import par iCal, Pump ou Booked.
          </HelpPopover>
        </h1>
        <Link to="/reservations">Toutes les réservations</Link>
      </header>
      {error && <p className="note" role="alert">
        {error}{" "}
        <button className="secondary" type="button" onClick={() => setRevision((value) => value + 1)}>Réessayer</button>
      </p>}
      {!reservations && !error && <p role="status">Chargement des imports récents…</p>}
      {reservations?.length === 0 && !error && <p>Aucune réservation importée dans les dernières 24 heures.</p>}
      {reservations && reservations.length > 0 && (
        <ul className="recent-reservations__list">
          {reservations.map((reservation) => (
            <li className="recent-reservations__row" key={reservation.id}>
              <div>
                <ReservationLink reservationId={reservation.id}>{reservation.hote_nom.trim() || "Voyageur non renseigné"}</ReservationLink>
                <p>{reservation.gite?.nom ?? reservation.placeholder?.label ?? "Sans hébergement"} · {bookingSources.label(getBookingSource(reservation))}</p>
              </div>
              <div>
                <time dateTime={reservation.date_entree.slice(0, 10)}>{formatDate(reservation.date_entree)}</time>
                {" → "}
                <time dateTime={reservation.date_sortie.slice(0, 10)}>{formatDate(reservation.date_sortie)}</time>
              </div>
              {hasIcalToVerifyMarker(reservation.commentaire) && (
                <span className="reservations-current-pill reservations-current-pill--to-verify">À vérifier</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

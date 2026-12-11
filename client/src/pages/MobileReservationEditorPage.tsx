import { Link, useNavigate, useSearchParams } from "react-router-dom";
import DesktopReservationDialog from "./shared/DesktopReservationDialog";
import { sanitizeMobileReservationBackHref } from "./shared/mobileReservationEditor";
import type { Reservation } from "../utils/types";

export default function MobileReservationEditorPage({ smsEnabled }: { smsEnabled: boolean }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fallback = params.get("origin") === "calendar" ? "/calendrier" : "/aujourdhui";
  const backHref = sanitizeMobileReservationBackHref(params.get("back"), fallback);
  const close = () => navigate(backHref, { replace: true });
  const mode = params.get("mode");
  const reservationId = params.get("reservationId")?.trim();
  const openReservation = (reservation: Reservation) => {
    const query = new URLSearchParams({ focus: reservation.id, year: reservation.date_entree.slice(0, 4) });
    if (reservation.gite_id) query.set("tab", reservation.gite_id);
    navigate(`/reservations?${query}#reservation-${encodeURIComponent(reservation.id)}`, { replace: true });
  };

  if (mode === "edit" && !reservationId) {
    return <section className="card">
      <p role="alert">La réservation à modifier est introuvable.</p>
      <Link to={backHref} replace>Revenir à la page précédente</Link>
    </section>;
  }

  return (
    <DesktopReservationDialog
      key={params.toString()}
      {...(mode === "edit" && reservationId
        ? { initialReservationId: reservationId }
        : { creation: {
            giteId: params.get("giteId")?.trim() ?? "",
            giteName: "",
            entry: params.get("entry")?.trim() ?? "",
            exit: params.get("exit")?.trim() ?? "",
          } })}
      smsEnabled={smsEnabled}
      onClose={close}
      onOpenReservation={openReservation}
      onDeleted={close}
    />
  );
}

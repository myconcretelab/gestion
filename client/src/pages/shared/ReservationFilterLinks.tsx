import type { ReservationListFilter } from "@contrats/shared";
import { Link } from "react-router-dom";
import { reservationsFilterHref } from "../../utils/reservationNavigation";
import "./reservationFilterLinks.css";

const filters: Array<{ value: ReservationListFilter | null; label: string }> = [
  { value: null, label: "Toutes les réservations" },
  { value: "recent", label: "Imports récents" },
  { value: "needs-review", label: "À vérifier" },
  { value: "unassigned", label: "Sans hébergement" },
];

export default function ReservationFilterLinks({ activeFilter }: { activeFilter: ReservationListFilter | null }) {
  return (
    <nav className="reservation-filter-links" aria-label="Filtres rapides des réservations">
      {filters.map(({ value, label }) => (
        <Link key={label} to={reservationsFilterHref(value)} aria-current={activeFilter === value ? "page" : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

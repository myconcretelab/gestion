import { lazy } from "react";
import { getReservationListFilter } from "@contrats/shared";
import { useSearchParams } from "react-router-dom";

const ReservationFollowUpList = lazy(() => import("../../pages/ReservationFollowUpList"));
const ReservationsPage = lazy(() => import("../../pages/ReservationsPage"));

export default function ReservationsView({ reportsEnabled }: { reportsEnabled: boolean }) {
  const [params] = useSearchParams();
  const filter = getReservationListFilter(params.get("filter"), params.get("recentImports"));
  return filter
    ? <ReservationFollowUpList key={filter} filter={filter} />
    : <ReservationsPage reportsEnabled={reportsEnabled} />;
}

import { Link, useLocation, type LinkProps } from "react-router-dom";
import { reservationDialogLink, type ReservationDialogView } from "../../utils/reservationNavigation";

type ReservationLinkProps = Omit<LinkProps, "to" | "state"> & {
  reservationId: string;
  view?: ReservationDialogView;
};

export default function ReservationLink({
  reservationId,
  view,
  ...props
}: ReservationLinkProps) {
  const location = useLocation();
  return <Link {...props} {...reservationDialogLink(location, { reservationId, view })} />;
}

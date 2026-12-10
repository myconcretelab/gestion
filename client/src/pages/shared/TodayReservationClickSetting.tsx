import type { TodayReservationClickAction } from "../../utils/todayWidgets";

export default function TodayReservationClickSetting({ value, onChange }: {
  value: TodayReservationClickAction;
  onChange: (value: TodayReservationClickAction) => void;
}) {
  return (
    <section className="today-reservation-click-setting">
      <label>
        <strong>Clic sur un rond de réservation (ordinateur)</strong>
        <select value={value} onChange={(event) => onChange(event.target.value === "reservation" ? "reservation" : "drawer")}>
          <option value="drawer">Ouvrir la fiche de réservation</option>
          <option value="reservation">Ouvrir la page Réservations</option>
        </select>
      </label>
    </section>
  );
}

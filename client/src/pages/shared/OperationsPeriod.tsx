import { addDays } from "../tasks/types";

type Props = {
  from: string;
  to: string;
  onFromChange: (day: string) => void;
  onToChange: (day: string) => void;
};

const formatDate = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("fr-FR");

export default function OperationsPeriod({ from, to, onFromChange, onToChange }: Props) {
  return (
    <details className="operations-period">
      <summary>Période de suivi · {formatDate(from)} — {formatDate(to)}</summary>
      <div className="cleaning-page__dates">
        <label>
          Du{" "}
          <input type="date" value={from} min={addDays(to, -366)} max={to}
            onChange={(event) => {
              const input = event.currentTarget;
              if (input.value && input.validity.valid) onFromChange(input.value);
            }}
          />
        </label>
        <label>
          Au{" "}
          <input type="date" value={to} min={from} max={addDays(from, 366)}
            onChange={(event) => {
              const input = event.currentTarget;
              if (input.value && input.validity.valid) onToChange(input.value);
            }}
          />
        </label>
      </div>
    </details>
  );
}

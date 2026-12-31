import { useState } from "react";
import { Link } from "react-router-dom";
import ActionsPanel from "./ActionsPanel";
import OperationsPeriod from "./shared/OperationsPeriod";
import { addDays, parisDay } from "./tasks/types";

export default function TasksPage({ canManage }: { canManage: boolean }) {
  const today = parisDay();
  const [from, setFrom] = useState(() => addDays(today, -30));
  const [to, setTo] = useState(() => addDays(today, 335));

  return (
    <div className="cleaning-page">
      <header className="cleaning-page__header">
        <div>
          <h1>Tâches</h1>
          {canManage ? <Link to="/parametres/taches" className="tw-text-button">Réglages des rappels</Link> : null}
        </div>
        <OperationsPeriod from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
      </header>
      <ActionsPanel from={from} to={to} />
    </div>
  );
}

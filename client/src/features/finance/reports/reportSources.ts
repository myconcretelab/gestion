import type { ReportWorkspace } from "./ReportsPage";
import type { EvaluatedOperation, ReportIssue } from "./reportModel";
import { canCurrentUserAccessPage } from "../../../utils/auth";
import type { Location } from "react-router-dom";
import { reservationDialogLink } from "../../../utils/reservationNavigation";

export const canAccessReportSource = (
  issue: ReportIssue,
  row?: EvaluatedOperation,
) =>
  canCurrentUserAccessPage(
    issue.kind === "operator"
      ? row?.propertyId === "unassigned"
        ? "reservations"
        : "gites"
      : issue.kind === "fiscal"
        ? "settings"
        : issue.kind === "settings" || issue.kind === "correction"
          ? "statistics"
          : "reservations",
  );
export function sourceCorrectionLink(
  workspace: ReportWorkspace,
  reportId: string,
  row: EvaluatedOperation,
  issue: ReportIssue,
  location: Location,
): { to: string; state?: ReturnType<typeof reservationDialogLink>["state"] } {
  const back = workspace.href(`/${reportId}`);
  if (issue.kind === "fiscal")
    return { to: `/parametres/entreprises?entreprise=${encodeURIComponent(issue.sourceId ?? "")}&back=${encodeURIComponent(back)}` };
  if (issue.kind === "settings" || issue.kind === "correction")
    return { to: workspace.href(`/${reportId}/modifier`) };
  if (issue.kind === "operator" && row.propertyId !== "unassigned")
    return { to: `/gites?gite=${encodeURIComponent(row.propertyId)}&section=base-fiche&back=${encodeURIComponent(back)}` };
  const reservationId = row.reservationId ?? row.reservation;
  if (row.categoryUncertain || issue.actionLabel === "Vérifier les prestations")
    return { to: `${workspace.href(`/ventiler/${encodeURIComponent(reservationId)}`)}&rapport=${encodeURIComponent(reportId)}` };
  return reservationDialogLink(location, { reservationId, view: issue.kind === "operator" ? "stay" : "payments" });
}

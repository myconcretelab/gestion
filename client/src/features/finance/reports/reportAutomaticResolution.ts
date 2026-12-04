import {
  formatReportValue,
  reportChanges,
  reportPaymentAlertSignature,
  reportPaymentReviewRequired,
  type ReportDefinition,
  type ReportResult,
  type ReportSnapshot,
} from "@contrats/shared";

/** A one-click resolution is safe only when the same operations keep their values and statuses. */
export function automaticResolutionNote(
  report: Pick<ReportDefinition, "kind">,
  reference: Pick<ReportSnapshot, "result">,
  result: ReportResult,
) {
  if (
    result.total !== reference.result.total ||
    result.reviewCount > 0 ||
    reportPaymentReviewRequired(result) ||
    reportPaymentAlertSignature(reference.result) !==
      reportPaymentAlertSignature(result)
  )
    return null;

  const changes = reportChanges(reference, result);
  if (!changes.length) return null;
  let dates = 0;
  let methods = 0;
  let estimates = 0;
  let excludedSources = 0;
  for (const { before, after } of changes) {
    if (
      !before ||
      !after ||
      before.value !== after.value ||
      before.status !== after.status
    )
      return null;
    const dateChanged = before.effectiveDate !== after.effectiveDate;
    const methodChanged = before.paymentMethod !== after.paymentMethod;
    const estimateChanged =
      Boolean(before.paymentDateEstimated) !==
      Boolean(after.paymentDateEstimated);
    const sourceChanged =
      before.declarationSourceSignature !== after.declarationSourceSignature;
    if (sourceChanged && before.status !== "excluded") return null;
    if (!dateChanged && !methodChanged && !estimateChanged && !sourceChanged)
      return null;
    if (dateChanged) dates++;
    if (methodChanged) methods++;
    if (estimateChanged) estimates++;
    if (sourceChanged) excludedSources++;
  }

  const detail = [
    dates && `${dates} date${dates > 1 ? "s" : ""}`,
    methods && `${methods} mode${methods > 1 ? "s" : ""} de paiement`,
    estimates && `${estimates} estimation${estimates > 1 ? "s" : ""} de date`,
    excludedSources &&
      `${excludedSources} modification${excludedSources > 1 ? "s" : ""} de données du registre hors périmètre`,
  ]
    .filter(Boolean)
    .join(", ");
  return `Résolution automatique : total inchangé (${formatReportValue(report, result.total)}). ${changes.length} opération${changes.length > 1 ? "s" : ""} modifiée${changes.length > 1 ? "s" : ""} : ${detail}. Valeurs retenues et statuts inchangés ; déclaration conservée.`;
}

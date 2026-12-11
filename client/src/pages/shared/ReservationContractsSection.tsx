import { getContractRemainingDueAmount } from "../../utils/contractBalance";
import { formatDate, formatEuro } from "../../utils/format";
import type { ReservationContractDocument } from "../../utils/types";
import HelpPopover from "./HelpPopover";
import "./reservationContracts.css";

export default function ReservationContractsSection({
  contracts, createHref, canWrite, busy, onNavigate,
}: {
  contracts: ReservationContractDocument[];
  createHref?: string;
  canWrite: boolean;
  busy: boolean;
  onNavigate: (href: string) => void;
}) {
  return (
    <section className="reservation-dialog__section">
      <div className="reservation-dialog__section-title">
        <h3>Contrats</h3>
        {contracts.length > 0 && (
          <HelpPopover label="Suivi des contrats">
            Le restant dû comprend les arrhes et le solde qui restent à payer sur le contrat.
          </HelpPopover>
        )}
      </div>
      {contracts.length > 0 ? (
        <div className="reservation-contracts-scroll" role="region" aria-label="Suivi des contrats" tabIndex={0}>
          <table className="table reservation-contracts-table" aria-label="Contrats liés">
            <thead>
              <tr>
                <th scope="col">N° de contrat</th>
                <th scope="col">Reçu en retour</th>
                <th scope="col">Arrhes payées</th>
                <th scope="col">Restant dû</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {contracts.map((contract) => {
                const href = `/contrats/${encodeURIComponent(contract.id)}`;
                const {
                  statut_reception_contrat, date_reception_contrat,
                  statut_paiement_arrhes, date_paiement_arrhes, mode_paiement_arrhes,
                  statut_paiement_solde, arrhes_montant, solde_montant,
                } = contract;
                const returnReceived = statut_reception_contrat === "recu";
                const depositPaid = statut_paiement_arrhes === "recu";
                const returnAction = returnReceived ? "Modifier le retour" : "Traiter le retour";
                const remainingDue = statut_paiement_arrhes && statut_paiement_solde &&
                  arrhes_montant != null && solde_montant != null
                  ? getContractRemainingDueAmount({ statut_paiement_arrhes, statut_paiement_solde, arrhes_montant, solde_montant })
                  : null;

                return (
                  <tr key={contract.id}>
                    <th scope="row">{contract.numero_contrat}</th>
                    <td>
                      {returnReceived ? "Reçu" : statut_reception_contrat ? "En attente" : "—"}
                      {returnReceived && date_reception_contrat && <small>{formatDate(date_reception_contrat)}</small>}
                    </td>
                    <td>
                      {depositPaid ? "Payées" : statut_paiement_arrhes ? "En attente" : "—"}
                      {depositPaid && mode_paiement_arrhes && <small>{mode_paiement_arrhes}</small>}
                      {depositPaid && date_paiement_arrhes && <small>{formatDate(date_paiement_arrhes)}</small>}
                    </td>
                    <td><strong>{remainingDue == null ? "—" : formatEuro(remainingDue)}</strong></td>
                    <td>
                      <div className="reservation-contracts-actions">
                        <button
                          type="button"
                          className="table-action table-action--neutral"
                          aria-label={`Détails du contrat ${contract.numero_contrat}`}
                          disabled={busy}
                          onClick={() => onNavigate(href)}
                        >
                          Détails
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            className="table-action table-action--neutral"
                            aria-label={`${returnAction} du contrat ${contract.numero_contrat}`}
                            disabled={busy}
                            onClick={() => onNavigate(`${href}?action=return`)}
                          >
                            {returnAction}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <p>Aucun document lié.</p>
          {canWrite && createHref && (
            <div>
              <button type="button" className="secondary" disabled={busy} onClick={() => onNavigate(createHref)}>
                Créer un contrat
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

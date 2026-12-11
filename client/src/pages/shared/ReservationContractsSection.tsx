import { getContractRemainingDueAmount } from "../../utils/contractBalance";
import { formatDate, formatEuro } from "../../utils/format";
import type { ReservationContractDocument } from "../../utils/types";
import ContractActionMenu from "./ContractActionMenu";
import HelpPopover from "./HelpPopover";
import "./reservationContracts.css";

export default function ReservationContractsSection({
  contracts, createHref, canWrite, canCreateInvoice, busy, onNavigate, onDelete,
}: {
  contracts: ReservationContractDocument[];
  createHref?: string;
  canWrite: boolean;
  canCreateInvoice: boolean;
  busy: boolean;
  onNavigate: (href: string) => void;
  onDelete: (contract: ReservationContractDocument) => void;
}) {
  return (
    <section className="reservation-dialog__section">
      <div className="reservation-dialog__section-title">
        <h3>Contrats</h3>
        {contracts.length > 0 && (
          <HelpPopover label="Suivi des contrats">
            Le restant dû comprend les arrhes et le solde qui restent à payer sur le contrat.
            Le bouton dans « Reçu en retour » ouvre le traitement d’un retour en attente.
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
                const returnHref = `${href}?action=return`;
                const remainingDue = statut_paiement_arrhes && statut_paiement_solde &&
                  arrhes_montant != null && solde_montant != null
                  ? getContractRemainingDueAmount({ statut_paiement_arrhes, statut_paiement_solde, arrhes_montant, solde_montant })
                  : null;

                return (
                  <tr key={contract.id}>
                    <th scope="row">{contract.numero_contrat}</th>
                    <td>
                      {statut_reception_contrat === "non_recu" && canWrite ? (
                        <button
                          type="button"
                          className="contract-return-trigger"
                          aria-label={`Traiter le retour du contrat ${contract.numero_contrat}`}
                          disabled={busy}
                          onClick={() => onNavigate(returnHref)}
                        >
                          Traiter le retour
                        </button>
                      ) : returnReceived ? "Reçu" : statut_reception_contrat ? "En attente" : "—"}
                      {returnReceived && date_reception_contrat && <small>{formatDate(date_reception_contrat)}</small>}
                    </td>
                    <td>
                      {depositPaid ? "Payées" : statut_paiement_arrhes ? "En attente" : "—"}
                      {depositPaid && mode_paiement_arrhes && <small>{mode_paiement_arrhes}</small>}
                      {depositPaid && date_paiement_arrhes && <small>{formatDate(date_paiement_arrhes)}</small>}
                    </td>
                    <td><strong>{remainingDue == null ? "—" : formatEuro(remainingDue)}</strong></td>
                    <td>
                      <ContractActionMenu
                        number={contract.numero_contrat}
                        hasSignedDocument={contract.has_signed_document === true}
                        hasEmail={contract.has_recipient_email !== false}
                        disabled={busy}
                        onDetails={() => onNavigate(href)}
                        onViewSignedDocument={() => onNavigate(`${href}?action=view-signed-document`)}
                        onEditSignedDocument={canWrite ? () => onNavigate(`${href}?action=signed-document`) : undefined}
                        onEditReturn={canWrite && returnReceived ? () => onNavigate(returnHref) : undefined}
                        onEmail={canWrite ? () => onNavigate(`${href}?action=email`) : undefined}
                        invoiceAction={canCreateInvoice ? {
                          onSelect: () => onNavigate(`/factures/nouvelle?fromContractId=${encodeURIComponent(contract.id)}`),
                        } : undefined}
                        onDelete={canWrite ? () => onDelete(contract) : undefined}
                      />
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

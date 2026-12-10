import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import {
  invoiceOperationChoices,
  type InvoiceFiscalInput,
} from "@contrats/shared";

export default function InvoiceOperationEditor({
  value,
  onChange,
}: {
  value: InvoiceFiscalInput["operation_kind"];
  onChange: (value: InvoiceFiscalInput["operation_kind"]) => void;
}) {
  return (
    <fieldset>
      <legend>
        Nature de l’opération facturée — B2B
        <HelpPopover
          label="Nature de l’opération facturée"
          documentationHref={helpDocumentation(
            "docs/superpdp-pilot.md",
            "nature-dopération-b2b--ajout-autorisé-du-16102026",
          )}
        >
          « Mixte » désigne des biens et des services distincts. Plusieurs
          taux de TVA peuvent s’appliquer à une même nature d’opération.
          Qualifiez-la avec votre conseil. Le choix est figé à l’émission.
        </HelpPopover>
      </legend>
      <label className="field">
        <span className="invoice-fiscal__label-row">
          <span>Biens, services ou mixte</span>
          <span className="invoice-fiscal__required">Requis</span>
        </span>
        <select
          id="invoice-operation-kind"
          value={value}
          onChange={(event) =>
            onChange(event.target.value as InvoiceFiscalInput["operation_kind"])
          }
        >
          <option value="unknown">À qualifier — aucun choix automatique</option>
          {invoiceOperationChoices.map(({ value: optionValue, label }) => (
            <option key={optionValue} value={optionValue}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p className="field-hint">
        Les paiements partiels, les factures de solde après acompte et les opérations
        déjà déclarées nécessitent un parcours dédié.
      </p>
    </fieldset>
  );
}

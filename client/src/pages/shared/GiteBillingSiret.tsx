import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import type { FiscalEstablishmentOption } from "../../utils/types";

export default function GiteBillingSiret({
  establishment,
  giteId,
}: {
  establishment?: FiscalEstablishmentOption;
  giteId: string | null;
}) {
  return (
    <div className="field">
      <div>
        <label htmlFor="gite-billing-siret">SIRET de l’établissement facturant</label>
        <HelpPopover
          label="SIRET de l’établissement facturant"
          documentationHref={helpDocumentation(
            "docs/fiscal-establishments-gites.md",
            "utilisation",
          )}
        >
          Le SIRET est partagé par les gîtes rattachés au même établissement.
        </HelpPopover>
      </div>
      <input
        id="gite-billing-siret"
        value={establishment?.siret ?? ""}
        readOnly
        placeholder="À renseigner dans l’établissement"
      />
      <a
        href={`/parametres/entreprises${giteId ? `?gite=${encodeURIComponent(giteId)}` : ""}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        Renseigner le SIRET et les rattachements (nouvel onglet)
      </a>
      <span className="field-hint">
        Enregistrez vos saisies avant d’ouvrir cet onglet, puis rechargez cette
        fiche après avoir changé ses rattachements.
      </span>
    </div>
  );
}

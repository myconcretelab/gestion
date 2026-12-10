import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import type { CleaningBillingMode } from "@contrats/shared";

type Props = {
  value: CleaningBillingMode;
  onChange: (mode: CleaningBillingMode) => void;
};

const choices: { value: CleaningBillingMode; label: string }[] = [
  { value: "extra", label: "En supplément" },
  { value: "included", label: "Inclus" },
  { value: "gift", label: "Offert" },
];

export default function CleaningBillingControl({ value, onChange }: Props) {
  return (
    <div className="cleaning-billing">
      <span className="cleaning-billing__label">
        Facturation du ménage
        <HelpPopover
          label="Facturation du ménage"
          documentationHref={helpDocumentation("README.md", "ménages")}
        >
          En supplément ajoute le forfait au séjour. « Inclus » indique que le prix saisi
          comprend déjà le ménage. « Offert » indique que la prestation est gratuite.
        </HelpPopover>
      </span>
      <div
        className="cleaning-billing__choices"
        role="group"
        aria-label="Facturation du ménage"
      >
        {choices.map((choice) => (
          <button
            key={choice.value}
            type="button"
            aria-pressed={value === choice.value}
            onClick={() => onChange(choice.value)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  );
}

import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import {
  bookingEmailTemplateKeys,
  bookingEmailTemplates,
  type BookingEmailTemplateKey,
} from "@contrats/shared";

export default function BookingEmailTemplatesEditor({
  templates,
  disabled,
  onChange,
}: {
  templates: Record<BookingEmailTemplateKey, { subject: string; body: string }>;
  disabled: boolean;
  onChange: (
    key: BookingEmailTemplateKey,
    field: "subject" | "body",
    value: string,
  ) => void;
}) {
  return (
    <div className="settings-sms-text-list settings-sms-texts" style={{ marginTop: 20 }}>
      <h3>
        Modèles d’e-mails de réservation
        <HelpPopover
          label="Modèles d’e-mails de réservation"
          documentationHref={helpDocumentation("docs/booking-payments.md", "textes-et-présentation-des-emails")}
        >
          Les modèles utilisent le logo, la photo principale publique du gîte
          et vos coordonnées. La confirmation client après paiement utilise le
          modèle « Confirmation de réservation ». Les propriétaires reçoivent
          des messages distincts.
        </HelpPopover>
      </h3>
      {bookingEmailTemplateKeys.map((key) => (
        <details key={key} className="settings-sms-text-row">
          <summary>
            <strong>{bookingEmailTemplates[key].label}</strong>
          </summary>
          <label className="field">
            Sujet
            <input
              type="text"
              value={templates[key].subject}
              disabled={disabled}
              onChange={(event) => onChange(key, "subject", event.target.value)}
            />
          </label>
          <label className="field">
            Corps du message
            <textarea
              rows={12}
              value={templates[key].body}
              disabled={disabled}
              onChange={(event) => onChange(key, "body", event.target.value)}
            />
          </label>
        </details>
      ))}
    </div>
  );
}

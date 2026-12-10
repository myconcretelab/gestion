import HelpPopover from "../shared/HelpPopover";
import helpDocumentation from "../shared/helpDocumentation";
import { otaGrossInputBasis, type OtaChannel } from "@contrats/shared";
import "../../features/finance/reports/ota.css";

export default function OtaChannelSettings({
  channel,
  disabled,
  onChange,
}: {
  channel: OtaChannel;
  disabled: boolean;
  onChange: (value: OtaChannel) => void;
}) {
  const update = (patch: Partial<OtaChannel>) =>
    onChange({ ...channel, ...patch });
  return (
    <fieldset className="ota-settings" disabled={disabled}>
      <legend>
        Règlements de la plateforme
        <HelpPopover
          label="Commissions"
          documentationHref={helpDocumentation("docs/ota-pricing.md")}
        >
          Chaque taux s’applique à partir de sa date d’effet. Les montants
          exacts du relevé et les commissions déjà enregistrées sont conservés.
        </HelpPopover>
      </legend>
      <div className="ota-channel">
        <label className="checkbox-inline">
          <input
            type="checkbox"
            checked={channel.automatic}
            onChange={(event) => update({ automatic: event.target.checked })}
          />
          Hébergement considéré réglé à 18 h le jour de l’arrivée
        </label>
        <div className="help-field">
          <label className="field">
            Prix d’hébergement enregistrés dans l’application
            <select
              value={channel.storedPriceBasis ?? "unknown"}
              onChange={(event) =>
                update({
                  storedPriceBasis: event.target
                    .value as OtaChannel["storedPriceBasis"],
                })
              }
            >
              <option value="unknown">Base non précisée</option>
              <option value="gross">Brut, avant commission</option>
              <option value="net">Net, après commission</option>
            </select>
          </label>
          <HelpPopover
            label="Prix d’hébergement enregistrés"
            documentationHref={helpDocumentation("docs/ota-pricing.md")}
          >
            Utilisé uniquement pour les estimations sans relevé. Les montants
            importés restent exacts et prioritaires.
          </HelpPopover>
        </div>
        <div className="help-field">
          <label className="field">
            Montant brut indiqué par la plateforme
            <select
              value={otaGrossInputBasis(channel.name, channel.grossInputBasis)}
              onChange={(event) =>
                update({
                  grossInputBasis: event.target
                    .value as OtaChannel["grossInputBasis"],
                })
              }
            >
              <option value="rental">
                Prix de location, hors options (Gîtes de France)
              </option>
              <option value="gross">
                Total brut, options comprises (Airbnb)
              </option>
            </select>
          </label>
          <HelpPopover
            label="Montant brut indiqué par la plateforme"
            documentationHref={helpDocumentation("docs/ota-pricing.md")}
          >
            Ce choix permet de saisir le montant du relevé puis de cocher les
            options à leurs tarifs enregistrés.
          </HelpPopover>
        </div>
        <label className="field">
          Arrondi de la commission
          <select
            value={channel.commissionRounding ?? "cent"}
            onChange={(event) =>
              update({
                commissionRounding: event.target
                  .value as OtaChannel["commissionRounding"],
              })
            }
          >
            <option value="cent">Au centime</option>
            <option value="euro">À l’euro le plus proche</option>
          </select>
        </label>
        <div className="help-field">
          <label className="field">
            Prestations soumises à commission
            <select
              value={channel.commissionScope ?? "all"}
              onChange={(event) =>
                update({
                  commissionScope: event.target
                    .value as OtaChannel["commissionScope"],
                })
              }
            >
              <option value="all">Hébergement et options</option>
              <option value="accommodation">Hébergement uniquement</option>
            </select>
          </label>
          <HelpPopover
            label="Prestations soumises à commission"
            documentationHref={helpDocumentation("docs/ota-pricing.md")}
          >
            La taxe de séjour reste hors commission. Pour Gîtes de France : 10
            %, arrondi à l’euro, hébergement uniquement.
          </HelpPopover>
        </div>
        <label className="field">
          Date utilisée pour choisir la commission
          <select
            value={channel.rateDateBasis}
            onChange={(event) =>
              update({
                rateDateBasis: event.target
                  .value as OtaChannel["rateDateBasis"],
              })
            }
          >
            <option value="payment">Date du versement</option>
            <option value="arrival">Date d’arrivée du séjour</option>
            <option value="booking">Date de réservation OTA, si connue</option>
          </select>
        </label>
        {channel.rates.map((rate, rateIndex) => (
          <div className="ota-rate" key={rateIndex}>
            <label className="field">
              À partir du
              <input
                aria-label={`Date d’effet ${channel.name} ${rateIndex + 1}`}
                type="date"
                required
                value={rate.effectiveFrom}
                onChange={(event) =>
                  update({
                    rates: channel.rates.map((item, i) =>
                      i === rateIndex
                        ? { ...item, effectiveFrom: event.target.value }
                        : item,
                    ),
                  })
                }
              />
            </label>
            <label className="field">
              Commission (%)
              <input
                aria-label={`Commission ${channel.name} ${rateIndex + 1}`}
                type="number"
                required
                min="0"
                max="99.99"
                step="0.01"
                value={rate.percent}
                onChange={(event) =>
                  update({
                    rates: channel.rates.map((item, i) =>
                      i === rateIndex
                        ? { ...item, percent: Number(event.target.value) }
                        : item,
                    ),
                  })
                }
              />
            </label>
            <button
              className="secondary"
              type="button"
              onClick={() =>
                update({
                  rates: channel.rates.filter((_, i) => i !== rateIndex),
                })
              }
            >
              Retirer ce taux
            </button>
          </div>
        ))}
        <div className="actions">
          <button
            className="secondary"
            type="button"
            disabled={channel.rates.length >= 100}
            onClick={() =>
              update({
                rates: [
                  ...channel.rates,
                  {
                    effectiveFrom: new Date().toISOString().slice(0, 10),
                    percent: 0,
                  },
                ],
              })
            }
          >
            Ajouter une commission datée
          </button>
        </div>
      </div>
    </fieldset>
  );
}

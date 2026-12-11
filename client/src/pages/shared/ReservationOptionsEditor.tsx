import { cleaningBillingPatch, getCleaningBillingMode, type CleaningBillingMode } from "@contrats/shared";
import CleaningBillingControl from "./CleaningBillingControl";
import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import { formatEuro } from "../../utils/format";
import {
  mergeReservationOptions,
  toNonNegativeInt,
  type ReservationServiceOptionKey,
  type NormalizedReservationOptions,
} from "../../utils/reservationOptions";
import type { ContratOptions, Gite } from "../../utils/types";

type ReservationOptionsEditorPreview = {
  total: number;
  label: string;
  byKey: Record<ReservationServiceOptionKey, number>;
};

type ReservationOptionsEditorProps = {
  options: ContratOptions | null | undefined;
  preview: ReservationOptionsEditorPreview;
  gite: Gite | null;
  guestCount: number;
  onChange: (next: ContratOptions) => void;
} & (
  | { layout?: "full" | "compact" | "drawer" }
  | { layout: "table"; editable: boolean; fees: { label: string; amount: number; total: number;
      onChange: (patch: { label?: string; amount?: number }) => void } }
);

const roundMoneyInput = (value: number) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.round(numeric * 100) / 100);
};

const ReservationOptionsEditor = (props: ReservationOptionsEditorProps) => {
  const { options, preview, gite, guestCount, onChange, layout = "full" } = props;
  const normalizedOptions = mergeReservationOptions(options);
  const defaultGuestCount = Math.max(1, toNonNegativeInt(guestCount, 1));
  const isDrawerLayout = layout === "drawer";

  const commit = (updater: (previous: NormalizedReservationOptions) => ContratOptions) => {
    onChange(mergeReservationOptions(updater(normalizedOptions)));
  };

  const toggleServiceOption = (key: ReservationServiceOptionKey, enabled: boolean) => {
    commit((previous) => {
      if (key === "draps") {
        return {
          ...previous,
          draps: {
            ...previous.draps,
            enabled,
            offert: enabled ? previous.draps?.offert ?? false : false,
            declared: enabled ? previous.draps?.declared ?? false : false,
            nb_lits: enabled ? Math.max(1, toNonNegativeInt(previous.draps?.nb_lits, defaultGuestCount)) : previous.draps?.nb_lits,
          },
        };
      }

      if (key === "linge_toilette") {
        return {
          ...previous,
          linge_toilette: {
            ...previous.linge_toilette,
            enabled,
            offert: enabled ? previous.linge_toilette?.offert ?? false : false,
            declared: enabled ? previous.linge_toilette?.declared ?? false : false,
            nb_personnes: enabled
              ? Math.max(1, toNonNegativeInt(previous.linge_toilette?.nb_personnes, defaultGuestCount))
              : previous.linge_toilette?.nb_personnes,
          },
        };
      }

      if (key === "chiens") {
        return {
          ...previous,
          chiens: {
            ...previous.chiens,
            enabled,
            offert: enabled ? previous.chiens?.offert ?? false : false,
            declared: enabled ? previous.chiens?.declared ?? false : false,
            nb: enabled ? Math.max(1, toNonNegativeInt(previous.chiens?.nb, 1)) : previous.chiens?.nb,
          },
        };
      }

      if (key === "menage") {
        return {
          ...previous,
          menage: {
            ...previous.menage,
            enabled,
            offert: enabled ? previous.menage?.offert ?? false : false,
            inclus: enabled ? previous.menage?.inclus ?? false : false,
            declared: enabled ? previous.menage?.declared ?? false : false,
          },
        };
      }

      return {
        ...previous,
        depart_tardif: {
          ...previous.depart_tardif,
          enabled,
          offert: enabled ? previous.depart_tardif?.offert ?? false : false,
          declared: enabled ? previous.depart_tardif?.declared ?? false : false,
        },
      };
    });
  };

  const setOffert = (key: ReservationServiceOptionKey, offert: boolean) => {
    commit((previous) => {
      if (key === "draps") return { ...previous, draps: { ...previous.draps, offert, ...(offert ? { inclus: false } : {}) } };
      if (key === "linge_toilette") return { ...previous, linge_toilette: { ...previous.linge_toilette, offert, ...(offert ? { inclus: false } : {}) } };
      if (key === "chiens") return { ...previous, chiens: { ...previous.chiens, offert, ...(offert ? { inclus: false } : {}) } };
      if (key === "menage") return { ...previous, menage: { ...previous.menage, offert } };
      return { ...previous, depart_tardif: { ...previous.depart_tardif, offert, ...(offert ? { inclus: false } : {}) } };
    });
  };

  const setCount = (key: "draps" | "linge_toilette" | "chiens", value: number) => {
    const count = toNonNegativeInt(value, 0);
    commit((previous) => {
      if (key === "draps") return { ...previous, draps: { ...previous.draps, nb_lits: count } };
      if (key === "linge_toilette") {
        return {
          ...previous,
          linge_toilette: { ...previous.linge_toilette, nb_personnes: count },
        };
      }
      return { ...previous, chiens: { ...previous.chiens, nb: count } };
    });
  };

  const setPrice = (key: "draps" | "depart_tardif" | "chiens", value: number) => {
    const amount = roundMoneyInput(value);
    commit((previous) => {
      if (key !== "depart_tardif") return { ...previous, [key]: { ...previous[key], prix_unitaire: amount } };
      return {
        ...previous,
        depart_tardif: { ...previous.depart_tardif, prix_forfait: amount },
      };
    });
  };

  const chiensTarif = normalizedOptions.chiens?.prix_unitaire ?? gite?.options_chiens_forfait ?? 0;

  if (props.layout === "table") {
    const { fees, editable } = props;
    const rows = [
      {
        key: "draps",
        label: "Draps",
        unit: "/ lit",
        count: ["Lits", normalizedOptions.draps.nb_lits] as const,
        price: normalizedOptions.draps.prix_unitaire ?? gite?.options_draps_par_lit ?? 0,
        editPrice: (value: number) => setPrice("draps", value),
      },
      {
        key: "linge_toilette",
        label: "Linge de toilette",
        unit: "/ pers.",
        count: ["Personnes", normalizedOptions.linge_toilette.nb_personnes] as const,
        price: gite?.options_linge_toilette_par_personne ?? 0,
      },
      {
        key: "menage",
        label: "Ménage de fin de séjour",
        unit: "Forfait",
        price: gite?.options_menage_forfait ?? 0,
      },
      {
        key: "depart_tardif",
        label: "Départ tardif",
        unit: "Forfait",
        price: normalizedOptions.depart_tardif.prix_forfait ?? gite?.options_depart_tardif_forfait ?? 0,
        editPrice: (value: number) => setPrice("depart_tardif", value),
      },
      {
        key: "chiens",
        label: "Chiens",
        unit: "/ chien / nuit",
        count: ["Chiens", normalizedOptions.chiens.nb] as const,
        price: chiensTarif,
        editPrice: (value: number) => setPrice("chiens", value),
      },
    ] as const;
    const priceDifference = Math.round((fees.total - preview.total - fees.amount) * 100) / 100;
    return (
      <div className="reservation-options-table-wrap">
        <table className="table reservation-options-table" role="table" aria-label="Options du séjour">
          <thead>
            <tr>
              <th scope="col">Prévue</th>
              <th scope="col">Option</th>
              <th scope="col">Qté</th>
              <th scope="col">Tarif</th>
              <th scope="col">Facturation</th>
              <th scope="col" className="reservation-options-table__amount">
                Supplément
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { key, label, unit, price } = row;
              const option = normalizedOptions[key];
              const mode = getCleaningBillingMode(option);
              const quantityEditable = editable && option.enabled;
              return (
                <tr
                  key={key}
                  className={`reservation-options-table__service${option.enabled ? "" : " reservation-options-table__inactive"}`}
                >
                  <td className="reservation-options-table__toggle">
                    <input
                      type="checkbox"
                      aria-label={`${label} · Prévue`}
                      checked={option.enabled}
                      disabled={!editable}
                      onChange={(event) => toggleServiceOption(key, event.target.checked)}
                    />
                  </td>
                  <th scope="row">{label}</th>
                  <td className="reservation-options-table__count" data-label="Quantité">
                    {"count" in row && option.enabled ? (
                      quantityEditable ? (
                        <input
                          className="reservation-options-table__quantity"
                          type="number"
                          min={0}
                          step={1}
                          aria-label={`${label} · Quantité (${row.count[0]})`}
                          value={row.count[1]}
                          onChange={(event) => setCount(row.key, Number(event.target.value))}
                        />
                      ) : (
                        row.count[1]
                      )
                    ) : option.enabled ? (
                      1
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="reservation-options-table__unit-price" data-label="Tarif">
                    <span className="reservation-options-table__rate">
                      {"editPrice" in row && quantityEditable ? (
                        <input
                          className="reservation-options-table__price"
                          type="number"
                          min={0}
                          step={0.01}
                          aria-label={`${label} · Tarif en euros`}
                          value={price}
                          onChange={(event) => row.editPrice(Number(event.target.value))}
                        />
                      ) : (
                        formatEuro(price)
                      )}
                      <small>{unit}</small>
                    </span>
                  </td>
                  <td className="reservation-options-table__billing" data-label="Facturation">
                    {option.enabled ? (
                      editable ? (
                        <select
                          aria-label={`${label} · Facturation`}
                          value={mode}
                          onChange={(event) => {
                            const billing = cleaningBillingPatch(
                              event.target.value as CleaningBillingMode,
                            );
                            commit((previous) => ({
                              ...previous,
                              [key]: { ...previous[key], ...billing },
                            }));
                          }}
                        >
                          <option value="extra">En supplément</option>
                          <option value="included">Inclus</option>
                          <option value="gift">Offert</option>
                        </select>
                      ) : mode === "included" ? (
                        "Inclus"
                      ) : mode === "gift" ? (
                        "Offert"
                      ) : (
                        "En supplément"
                      )
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="reservation-options-table__amount">
                    {option.enabled ? formatEuro(preview.byKey[key]) : "—"}
                  </td>
                </tr>
              );
            })}
            <tr className="reservation-options-table__fees">
              <td />
              <th scope="row">Frais complémentaires</th>
              <td colSpan={3}>
                {editable ? (
                  <input
                    type="text"
                    placeholder="Libellé"
                    aria-label="Frais complémentaires · Libellé"
                    value={fees.label}
                    onChange={(event) => fees.onChange({ label: event.target.value })}
                  />
                ) : (
                  fees.label || "—"
                )}
              </td>
              <td className="reservation-options-table__amount">
                {editable ? (
                  <input
                    className="reservation-options-table__price"
                    type="number"
                    min={0}
                    step={0.01}
                    aria-label="Frais complémentaires · Montant en euros"
                    value={fees.amount}
                    onChange={(event) => fees.onChange({ amount: Number(event.target.value) })}
                  />
                ) : (
                  formatEuro(fees.amount)
                )}
              </td>
            </tr>
            {priceDifference ? (
              <tr>
                <td />
                <th scope="row" colSpan={4}>
                  Écart avec les tarifs actuels{" "}
                  <HelpPopover
                    label="Écart avec les tarifs actuels"
                    documentationHref={helpDocumentation(
                      "docs/booking-payments.md",
                      "origine-et-règlements-de-la-réservation",
                    )}
                  >
                    Le montant enregistré pour ce séjour est conservé. Modifier une option
                    recalcule les suppléments avec les tarifs affichés.
                  </HelpPopover>
                </th>
                <td className="reservation-options-table__amount">{formatEuro(priceDifference)}</td>
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={5}>
                Total des suppléments
              </th>
              <td className="reservation-options-table__amount">{formatEuro(fees.total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }

  return (
    <div className={`reservation-options-editor reservation-options-editor--${layout}`}>
      <div className="reservations-options-list">
        <div className="reservations-option-line">
          <div className="reservations-option-main">
            <span className="reservations-option-title">Draps</span>
            <span className="field-hint">
              {formatEuro(normalizedOptions.draps?.prix_unitaire ?? gite?.options_draps_par_lit ?? 0)} / lit / séjour
            </span>
            <div className="reservations-option-switches">
              <div className="switch-group switch-group--table">
                <span>Activer</span>
                <label className="switch switch--compact">
                  <input
                    type="checkbox"
                    checked={normalizedOptions.draps?.enabled ?? false}
                    onChange={(event) => toggleServiceOption("draps", event.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <div className="switch-group switch-group--table">
                <span>Offert</span>
                <label className="switch switch--compact switch--pink">
                  <input
                    type="checkbox"
                    checked={normalizedOptions.draps?.offert ?? false}
                    disabled={!normalizedOptions.draps?.enabled}
                    onChange={(event) => setOffert("draps", event.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <label className="checkbox-inline">
                <input type="checkbox" aria-label="draps inclus dans le prix" checked={normalizedOptions.draps?.inclus ?? false} disabled={!normalizedOptions.draps?.enabled}
                  onChange={event => commit(previous => ({ ...previous, draps: { ...previous.draps, inclus: event.target.checked, ...(event.target.checked ? { offert: false } : {}) } }))} />
                Inclus dans le prix
              </label>
            </div>
          </div>
          <div className="reservations-option-controls">
            <div className="reservations-option-fields">
              <label className="reservations-option-count">
                Lits
                <input
                  type="number"
                  min={0}
                  value={normalizedOptions.draps?.nb_lits ?? 0}
                  disabled={!normalizedOptions.draps?.enabled}
                  onChange={(event) => setCount("draps", Number(event.target.value))}
                />
              </label>
              <label className="reservations-option-count">
                Prix / lit
                <span className="reservations-option-input reservations-option-input--currency">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={normalizedOptions.draps?.prix_unitaire ?? gite?.options_draps_par_lit ?? 0}
                    disabled={!normalizedOptions.draps?.enabled}
                    onChange={(event) => setPrice("draps", Number(event.target.value))}
                  />
                  <span className="reservations-option-unit">€</span>
                </span>
              </label>
            </div>
            <div className="reservations-option-footer">
              <span className="reservations-option-amount">{formatEuro(preview.byKey.draps)}</span>
            </div>
          </div>
        </div>

        <div className="reservations-option-line">
          <div className="reservations-option-main">
            <span className="reservations-option-title">Linge de toilette</span>
            <span className="field-hint">{formatEuro(gite?.options_linge_toilette_par_personne ?? 0)} / personne / séjour</span>
            <div className="reservations-option-switches">
              <div className="switch-group switch-group--table">
                <span>Activer</span>
                <label className="switch switch--compact">
                  <input
                    type="checkbox"
                    checked={normalizedOptions.linge_toilette?.enabled ?? false}
                    onChange={(event) => toggleServiceOption("linge_toilette", event.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <div className="switch-group switch-group--table">
                <span>Offert</span>
                <label className="switch switch--compact switch--pink">
                  <input
                    type="checkbox"
                    checked={normalizedOptions.linge_toilette?.offert ?? false}
                    disabled={!normalizedOptions.linge_toilette?.enabled}
                    onChange={(event) => setOffert("linge_toilette", event.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <label className="checkbox-inline">
                <input type="checkbox" aria-label="linge_toilette inclus dans le prix" checked={normalizedOptions.linge_toilette?.inclus ?? false} disabled={!normalizedOptions.linge_toilette?.enabled}
                  onChange={event => commit(previous => ({ ...previous, linge_toilette: { ...previous.linge_toilette, inclus: event.target.checked, ...(event.target.checked ? { offert: false } : {}) } }))} />
                Inclus dans le prix
              </label>
            </div>
          </div>
          <div className="reservations-option-controls">
            <div className="reservations-option-fields">
              <label className="reservations-option-count">
                Personnes
                <input
                  type="number"
                  min={0}
                  value={normalizedOptions.linge_toilette?.nb_personnes ?? 0}
                  disabled={!normalizedOptions.linge_toilette?.enabled}
                  onChange={(event) => setCount("linge_toilette", Number(event.target.value))}
                />
              </label>
              {isDrawerLayout ? <div className="reservations-option-field-spacer" aria-hidden="true" /> : null}
            </div>
            <div className="reservations-option-footer">
              <span className="reservations-option-amount">{formatEuro(preview.byKey.linge_toilette)}</span>
            </div>
          </div>
        </div>

        <div className="reservations-option-line">
          <div className="reservations-option-main">
            <span className="reservations-option-title">Ménage fin de séjour</span>
            <span className="field-hint">Forfait {formatEuro(gite?.options_menage_forfait ?? 0)}</span>
            <div className="reservations-option-switches">
              <div className="switch-group switch-group--table">
                <span>Prévu</span>
                <label className="switch switch--compact">
                  <input
                    type="checkbox"
                    checked={normalizedOptions.menage?.enabled ?? false}
                    onChange={(event) => toggleServiceOption("menage", event.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
            </div>
            {normalizedOptions.menage?.enabled ? (
              <CleaningBillingControl value={getCleaningBillingMode(normalizedOptions.menage)}
                onChange={(mode) => commit((previous) => ({ ...previous, menage: { ...previous.menage, ...cleaningBillingPatch(mode) } }))} />
            ) : null}
          </div>
          <div className="reservations-option-controls">
            <div className="reservations-option-fields">
              {isDrawerLayout ? (
                <>
                  <div className="reservations-option-field-spacer" aria-hidden="true" />
                  <div className="reservations-option-field-spacer" aria-hidden="true" />
                </>
              ) : null}
            </div>
            <div className="reservations-option-footer">
              <span className="reservations-option-amount">{normalizedOptions.menage?.enabled && normalizedOptions.menage.inclus ? "Inclus" : formatEuro(preview.byKey.menage)}</span>
            </div>
          </div>
        </div>

        <div className="reservations-option-line">
          <div className="reservations-option-main">
            <span className="reservations-option-title">Départ tardif</span>
            <span className="field-hint">
              Forfait {formatEuro(normalizedOptions.depart_tardif?.prix_forfait ?? gite?.options_depart_tardif_forfait ?? 0)}
            </span>
            <div className="reservations-option-switches">
              <div className="switch-group switch-group--table">
                <span>Activer</span>
                <label className="switch switch--compact">
                  <input
                    type="checkbox"
                    checked={normalizedOptions.depart_tardif?.enabled ?? false}
                    onChange={(event) => toggleServiceOption("depart_tardif", event.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <div className="switch-group switch-group--table">
                <span>Offert</span>
                <label className="switch switch--compact switch--pink">
                  <input
                    type="checkbox"
                    checked={normalizedOptions.depart_tardif?.offert ?? false}
                    disabled={!normalizedOptions.depart_tardif?.enabled}
                    onChange={(event) => setOffert("depart_tardif", event.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <label className="checkbox-inline">
                <input type="checkbox" aria-label="depart_tardif inclus dans le prix" checked={normalizedOptions.depart_tardif?.inclus ?? false} disabled={!normalizedOptions.depart_tardif?.enabled}
                  onChange={event => commit(previous => ({ ...previous, depart_tardif: { ...previous.depart_tardif, inclus: event.target.checked, ...(event.target.checked ? { offert: false } : {}) } }))} />
                Inclus dans le prix
              </label>
            </div>
          </div>
          <div className="reservations-option-controls">
            <div className="reservations-option-fields">
              <label className="reservations-option-count">
                Forfait
                <span className="reservations-option-input reservations-option-input--currency">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={normalizedOptions.depart_tardif?.prix_forfait ?? gite?.options_depart_tardif_forfait ?? 0}
                    disabled={!normalizedOptions.depart_tardif?.enabled}
                    onChange={(event) => setPrice("depart_tardif", Number(event.target.value))}
                  />
                  <span className="reservations-option-unit">€</span>
                </span>
              </label>
              {isDrawerLayout ? <div className="reservations-option-field-spacer" aria-hidden="true" /> : null}
            </div>
            <div className="reservations-option-footer">
              <span className="reservations-option-amount">{formatEuro(preview.byKey.depart_tardif)}</span>
            </div>
          </div>
        </div>

        <div className="reservations-option-line">
          <div className="reservations-option-main">
            <span className="reservations-option-title">Chiens</span>
            <span className="field-hint">{formatEuro(chiensTarif)} / nuit / chien</span>
            <div className="reservations-option-switches">
              <div className="switch-group switch-group--table">
                <span>Activer</span>
                <label className="switch switch--compact">
                  <input
                    type="checkbox"
                    checked={normalizedOptions.chiens?.enabled ?? false}
                    onChange={(event) => toggleServiceOption("chiens", event.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <div className="switch-group switch-group--table">
                <span>Offert</span>
                <label className="switch switch--compact switch--pink">
                  <input
                    type="checkbox"
                    checked={normalizedOptions.chiens?.offert ?? false}
                    disabled={!normalizedOptions.chiens?.enabled}
                    onChange={(event) => setOffert("chiens", event.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>
              <label className="checkbox-inline">
                <input type="checkbox" aria-label="chiens inclus dans le prix" checked={normalizedOptions.chiens?.inclus ?? false} disabled={!normalizedOptions.chiens?.enabled}
                  onChange={event => commit(previous => ({ ...previous, chiens: { ...previous.chiens, inclus: event.target.checked, ...(event.target.checked ? { offert: false } : {}) } }))} />
                Inclus dans le prix
              </label>
            </div>
          </div>
          <div className="reservations-option-controls">
            <div className="reservations-option-fields">
              <label className="reservations-option-count">
                Nb chiens
                <input
                  type="number"
                  min={0}
                  value={normalizedOptions.chiens?.nb ?? 0}
                  disabled={!normalizedOptions.chiens?.enabled}
                  onChange={(event) => setCount("chiens", Number(event.target.value))}
                />
              </label>
              <label className="reservations-option-count">
                Prix / nuit
                <span className="reservations-option-input reservations-option-input--currency">
                  <input
                    type="number"
                    min={0}
                    step={0.01}
                    value={chiensTarif}
                    disabled={!normalizedOptions.chiens?.enabled}
                    onChange={(event) => setPrice("chiens", Number(event.target.value))}
                  />
                  <span className="reservations-option-unit">€</span>
                </span>
              </label>
            </div>
            <div className="reservations-option-footer">
              <span className="reservations-option-amount">{formatEuro(preview.byKey.chiens)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReservationOptionsEditor;

import HelpPopover from "../../../pages/shared/HelpPopover";
import helpDocumentation from "../../../pages/shared/helpDocumentation";
import { useId, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { ReportWorkspace } from "./ReportsPage";
import {
  NIGHT_GUEST_GROUPS,
  nightGuestGroupsLabel,
  reportIncludesBookingSource,
} from "@contrats/shared";
import AccommodationBreakdown from "./AccommodationBreakdown";
import ReportPlatformAmounts from "./ReportPlatformAmounts";
import ReportNightRegistrationSettings from "./ReportNightRegistrationSettings";
import ReportPageHeader from "./ReportPageHeader";
import {
  categoryLabel,
  cadenceLabel,
  createReport,
  evaluateWorkspaceReport,
  formatReportValue,
  getReportPeriod,
  reportAmountBasisLabel,
  reportTotalLabel,
  REPORT_CATEGORIES,
  BOOKING_SOURCES,
  REPORT_TEMPLATES,
  reportBookingSourcesLabel,
  type ReportCadence,
  type ReportDefinition,
  type ReportKind,
} from "./reportModel";
import {
  ReportBadge,
  ReportDialog,
  ReportIcon,
  ReportKindIcon,
} from "./ReportUi";

export default function ReportEditor({
  workspace,
}: {
  workspace: ReportWorkspace;
}) {
  const { reportId } = useParams();
  const {
    state,
    setDraft,
    mutate,
    saving,
    propertyName,
    month,
    href,
    canEdit,
    notify,
    storageError,
    error: workspaceError,
  } = workspace;
  const navigate = useNavigate();
  const formId = useId();
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [mobilePane, setMobilePane] = useState("settings");
  const base = state.reports.find((report) => report.id === reportId);
  const hasConfirmedCopy = Boolean(
    base &&
    Object.entries(state.progress).some(
      ([key, progress]) =>
        key.startsWith(`${base.id}:`) &&
        (progress.snapshot || progress.resolutions?.length),
    ),
  );
  const draftKey = reportId ?? "new";
  const draft = state.drafts[draftKey] ?? base;
  const [error, setError] = useState("");
  const choose = (kind: ReportKind) => {
    const next = {
      ...createReport(kind, crypto.randomUUID()),
      propertyIds: state.properties.map((property) => property.id),
    };
    if (kind === "social") {
      next.operatorId =
        state.operators.find((operator) => !operator.legacy)?.id ?? null;
      next.propertyIds = state.properties
        .filter(
          (property) =>
            !next.operatorId || property.operatorId === next.operatorId,
        )
        .map((property) => property.id);
      next.recipient =
        state.operators.find((operator) => operator.id === next.operatorId)
          ?.name ?? "À renseigner";
    }
    setDraft(draftKey, next);
    setChoosingTemplate(false);
  };
  if (!canEdit)
    return (
      <div className="rp-empty">
        <h1>Consultation des rapports</h1>
        <p>
          Votre profil permet de consulter les rapports. La modification
          nécessite un droit d’écriture.
        </p>
        <Link to={href()}>Revenir aux rapports</Link>
      </div>
    );
  if (reportId && !base)
    return (
      <div className="rp-empty">
        <h1>Rapport introuvable</h1>
        <Link to={href()}>Revenir aux rapports</Link>
      </div>
    );
  const templates = (
    <div className="rp-template-grid">
      {REPORT_TEMPLATES.map((template) => (
        <button
          type="button"
          key={template.kind}
          className="rp-template-card"
          onClick={() => choose(template.kind)}
        >
          <ReportKindIcon kind={template.kind} />
          <strong>{template.name}</strong>
          <span>{template.description}</span>
          <span className="rp-template-card__action">
            Utiliser ce modèle <ReportIcon name="arrow" />
          </span>
        </button>
      ))}
    </div>
  );
  if (!draft)
    return (
      <>
        <ReportPageHeader
          title="Nouveau rapport"
          back={{ to: href(), label: "Tous les rapports" }}
        />
        {templates}
        <p className="rp-template-note">
          <ReportIcon name="info" />
          Sélectionnez les logements, les catégories et la période à utiliser.
        </p>
      </>
    );

  const fixedDate = draft.kind === "social" || draft.kind === "tourist";
  const bookingSources = [
    ...new Set([
      ...BOOKING_SOURCES,
      ...state.operations.map(
        (operation) => operation.bookingSource ?? operation.channel,
      ),
      ...(draft.bookingSources ?? []),
    ]),
  ];
  const update = (patch: Partial<ReportDefinition>) => {
    if ("bookingSources" in patch) patch.excludedBookingSources = undefined;
    if (patch.propertyIds && draft.nightRegistrations)
      patch.nightRegistrations = Object.fromEntries(
        Object.entries(draft.nightRegistrations).filter(([id]) =>
          patch.propertyIds!.includes(id),
        ),
      );
    setError("");
    setDraft(draftKey, { ...draft, ...patch });
  };
  const result = evaluateWorkspaceReport(state, draft, month);
  const baseline = base ? evaluateWorkspaceReport(state, base, month) : null;
  const previousIds = new Set(
    baseline?.rows
      .filter((row) => row.status === "included")
      .map((row) => row.id),
  );
  const nextIds = new Set(
    result.rows.filter((row) => row.status === "included").map((row) => row.id),
  );
  const additions = [...nextIds].filter((id) => !previousIds.has(id)).length;
  const removals = [...previousIds].filter((id) => !nextIds.has(id)).length;
  const difference = result.total - (baseline?.total ?? 0);
  const operator = state.operators.find((row) => row.id === draft.operatorId);
  const recipient =
    draft.kind === "social" ? (operator?.name ?? "") : draft.recipient;
  const changed =
    !base ||
    JSON.stringify({ ...draft, recipient, favorite: base.favorite }) !==
      JSON.stringify(base);
  const publish = async (event: FormEvent) => {
    event.preventDefault();
    if (
      !draft.name.trim() ||
      (draft.kind !== "social" && !recipient.trim()) ||
      !draft.propertyIds.length ||
      !draft.categories.length ||
      draft.bookingSources?.length === 0 ||
      (draft.kind === "social" && !operator)
    ) {
      setError(
        draft.kind === "social"
          ? "Renseignez un nom, un exploitant, au moins un logement, une catégorie et une source."
          : "Renseignez un nom, un destinataire, au moins un logement, une catégorie et une source.",
      );
      setMobilePane("settings");
      const fieldId =
        draft.kind === "social" && !operator
          ? "rp-report-operator"
          : !draft.name.trim()
            ? "rp-report-name"
            : draft.kind !== "social" && !recipient.trim()
              ? "rp-report-recipient"
              : !draft.propertyIds.length
                ? "rp-report-properties"
                : !draft.categories.length
                  ? "rp-report-categories"
                  : "rp-report-sources";
      window.requestAnimationFrame(() =>
        document.getElementById(fieldId)?.focus(),
      );
      return;
    }
    if (
      !(await mutate({
        type: "save",
        definition: {
          ...draft,
          name: draft.name.trim(),
          recipient: recipient.trim(),
        },
      }))
    )
      return;
    setDraft(draftKey, null);
    notify(
      base
        ? "Les nouvelles règles sont appliquées. Les copies confirmées sont conservées."
        : "Rapport créé.",
    );
    navigate(href(`/${draft.id}`));
  };
  return (
    <>
      <ReportPageHeader
        title={base ? "Réglages" : "Nouveau rapport"}
        back={{
          to: href(base ? `/${base.id}` : ""),
          label: base ? "Revenir au rapport" : "Tous les rapports",
        }}
        status={
          state.drafts[draftKey] && changed ? (
            <ReportBadge tone="attention">Brouillon non appliqué</ReportBadge>
          ) : undefined
        }
        meta={
          <>
            <span>{base?.name ?? draft.name}</span>
            {state.drafts[draftKey] && (
              <span className="rp-save-indicator">
                <ReportIcon name={storageError ? "info" : "check"} />
                {storageError
                  ? "En mémoire uniquement"
                  : "Enregistré dans cet onglet"}
              </span>
            )}
          </>
        }
        actions={
          <button
            type="submit"
            form={formId}
            className="rp-button"
            disabled={saving}
          >
            <ReportIcon name="check" />
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
        }
      />
      <div className="rp-mobile-panes" aria-label="Vue de l’éditeur">
        <button
          type="button"
          aria-pressed={mobilePane === "settings"}
          onClick={() => setMobilePane("settings")}
        >
          <ReportIcon name="settings" />
          Réglages
        </button>
        <button
          type="button"
          aria-pressed={mobilePane === "preview"}
          onClick={() => setMobilePane("preview")}
        >
          <ReportIcon name="document" />
          Aperçu · {formatReportValue(draft, result.total)}
        </button>
      </div>
      <form
        id={formId}
        className={`rp-editor rp-editor--${mobilePane}`}
        onSubmit={(event) => void publish(event)}
        noValidate
      >
        <div className="rp-editor-layout">
          <div className="rp-editor-settings">
            <section className="rp-panel rp-editor-section">
              <div className="rp-section-title">
                <span>01</span>
                <div>
                  <h2>Identification</h2>
                </div>
              </div>
              <label className="rp-field">
                Nom du rapport
                <input
                  id="rp-report-name"
                  required
                  maxLength={100}
                  value={draft.name}
                  onChange={(event) => update({ name: event.target.value })}
                  placeholder="Ex. Recettes du propriétaire"
                />
              </label>
              {draft.kind !== "social" && (
                <label className="rp-field">
                  Destinataire ou usage
                  <input
                    id="rp-report-recipient"
                    required
                    maxLength={120}
                    value={draft.recipient}
                    onChange={(event) =>
                      update({ recipient: event.target.value })
                    }
                    placeholder="Ex. Propriétaire · Maison du verger"
                  />
                </label>
              )}
              <label className="rp-field">
                Description <span className="rp-optional">Facultatif</span>
                <textarea
                  rows={2}
                  maxLength={350}
                  value={draft.description}
                  onChange={(event) =>
                    update({ description: event.target.value })
                  }
                />
              </label>
              {!base && (
                <button
                  type="button"
                  className="rp-text-button"
                  onClick={() => setChoosingTemplate(true)}
                >
                  Changer de modèle
                </button>
              )}
            </section>
            <section className="rp-panel rp-editor-section">
              <div className="rp-section-title">
                <span>02</span>
                <div>
                  <h2>Périmètre</h2>
                </div>
              </div>
              {draft.kind === "social" && (
                <label className="rp-field">
                  Exploitant
                  <select
                    id="rp-report-operator"
                    value={draft.operatorId ?? ""}
                    onChange={(event) => {
                      const operatorId = event.target.value || null;
                      const operator = state.operators.find(
                        (row) => row.id === operatorId,
                      );
                      update({
                        operatorId,
                        recipient: operator?.name ?? "",
                        propertyIds: state.properties
                          .filter(
                            (property) =>
                              !operatorId ||
                              !property.operatorId ||
                              property.operatorId === operatorId,
                          )
                          .filter(
                            (property) =>
                              !draft.managerId ||
                              property.managerId === draft.managerId,
                          )
                          .map((property) => property.id),
                      });
                    }}
                  >
                    <option value="">Rattachement à vérifier</option>
                    {state.operators.map((operator) => (
                      <option key={operator.id} value={operator.id}>
                        {operator.name}
                        {operator.legacy ? " · propriétaire historique" : ""}
                      </option>
                    ))}
                  </select>
                  <small>
                    Identité à laquelle les recettes du rapport sont rattachées,
                    d’après l’établissement facturant des logements.
                    {operator?.legacy &&
                      " Ce propriétaire provient d’un ancien rattachement : l’établissement facturant reste à confirmer."}
                  </small>
                </label>
              )}
              <div className="help-field">
                <label className="rp-field">
                  Gestionnaire
                  <select
                    id="rp-report-manager"
                    value={draft.managerId ?? ""}
                    onChange={(event) => {
                      const managerId = event.target.value || null;
                      const manager = state.managers?.find(
                        (row) => row.id === managerId,
                      );
                      update({
                        managerId,
                        ...(draft.kind !== "social" && manager
                          ? { recipient: manager.name }
                          : {}),
                        propertyIds: state.properties
                          .filter(
                            (property) =>
                              !managerId || property.managerId === managerId,
                          )
                          .filter(
                            (property) =>
                              draft.kind !== "social" ||
                              !draft.operatorId ||
                              !property.operatorId ||
                              property.operatorId === draft.operatorId,
                          )
                          .map((property) => property.id),
                      });
                    }}
                  >
                    <option value="">Tous les gestionnaires</option>
                    {draft.managerId &&
                      !state.managers?.some(
                        (manager) => manager.id === draft.managerId,
                      ) && (
                        <option value={draft.managerId}>
                          Gestionnaire à vérifier
                        </option>
                      )}
                    {state.managers?.map((manager) => (
                      <option key={manager.id} value={manager.id}>
                        {manager.name}
                      </option>
                    ))}
                  </select>
                </label>
                <HelpPopover
                  label="Gestionnaire"
                  documentationHref={helpDocumentation(
                    "docs/reports.md",
                    "sources-et-calculs",
                  )}
                >
                  {draft.kind === "social"
                    ? "Filtre facultatif parmi les logements de l’exploitant. Avec « Tous les gestionnaires », aucun filtre supplémentaire n’est appliqué."
                    : "Le choix d’un gestionnaire sélectionne ses logements. Vous pouvez ensuite affiner la sélection."}
                </HelpPopover>
              </div>
              <fieldset
                className="rp-choice-fieldset"
                id="rp-report-properties"
                tabIndex={-1}
              >
                <legend>Logements concernés</legend>
                <div className="rp-property-choices">
                  {state.properties.map((property) => (
                    <label
                      key={property.id}
                      className={`rp-property-choice${draft.propertyIds.includes(property.id) ? " is-selected" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={draft.propertyIds.includes(property.id)}
                        disabled={
                          (Boolean(draft.managerId) &&
                            draft.managerId !== property.managerId) ||
                          (draft.kind === "social" &&
                            Boolean(draft.operatorId) &&
                            Boolean(property.operatorId) &&
                            draft.operatorId !== property.operatorId)
                        }
                        onChange={(event) =>
                          update({
                            propertyIds: event.target.checked
                              ? [...draft.propertyIds, property.id]
                              : draft.propertyIds.filter(
                                  (id) => id !== property.id,
                                ),
                          })
                        }
                      />
                      <span className="rp-property-initials">
                        {property.initials}
                      </span>
                      <span>{property.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset
                className="rp-choice-fieldset"
                id="rp-report-sources"
                tabIndex={-1}
              >
                <legend>
                  Sources de réservation
                  <HelpPopover
                    label="Sources de réservation"
                    documentationHref={helpDocumentation(
                      "docs/reports.md",
                      "sources-et-calculs",
                    )}
                  >
                    {draft.kind === "tourist"
                      ? "Sélectionnez les sources dont vous déclarez les nuitées. Décochez les plateformes qui les déclarent pour vous."
                      : "Seules les réservations des sources cochées alimentent le rapport, quel que soit leur moyen de paiement."}
                  </HelpPopover>
                </legend>
                <div className="rp-source-shortcuts">
                  <button
                    type="button"
                    className="rp-text-button"
                    aria-pressed={
                      draft.bookingSources === undefined &&
                      !draft.excludedBookingSources?.length
                    }
                    onClick={() => update({ bookingSources: undefined })}
                  >
                    Toutes les sources
                  </button>
                  <button
                    type="button"
                    className="rp-text-button"
                    aria-pressed={
                      draft.bookingSources?.length === 1 &&
                      draft.bookingSources[0] === "Direct"
                    }
                    onClick={() => update({ bookingSources: ["Direct"] })}
                  >
                    Direct uniquement
                  </button>
                </div>
                <div className="rp-category-choices">
                  {bookingSources.map((source) => {
                    const selected = reportIncludesBookingSource(draft, {
                      channel: source,
                    });
                    return (
                      <label
                        key={source}
                        className={selected ? "is-selected" : ""}
                      >
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={(event) => {
                            const current =
                              draft.bookingSources ??
                              bookingSources.filter((value) =>
                                reportIncludesBookingSource(draft, {
                                  channel: value,
                                }),
                              );
                            update({
                              bookingSources: event.target.checked
                                ? [...current, source]
                                : current.filter((value) => value !== source),
                            });
                          }}
                        />
                        {source}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              {draft.kind === "tourist" && (
                <fieldset className="rp-choice-fieldset">
                  <legend>
                    Occupants à compter
                    <HelpPopover
                      label="Occupants à compter"
                      documentationHref={helpDocumentation(
                        "docs/reports.md",
                        "nuitées--règles-communes-et-macarons-légers",
                      )}
                    >
                      {draft.nightDeclaration
                        ? "Le total à déclarer compte les adultes taxables, après exonérations. La synthèse détaille aussi les enfants, les bébés et les autres exonérations."
                        : "Par défaut, seuls les adultes sont comptés. Les enfants et les bébés restent exclus tant que vous ne les sélectionnez pas."}
                    </HelpPopover>
                  </legend>
                  <div className="rp-category-choices">
                    {NIGHT_GUEST_GROUPS.map((group) => {
                      const selected = draft.nightGuests ?? ["adults"];
                      return (
                        <label
                          key={group.id}
                          className={
                            selected.includes(group.id) ? "is-selected" : ""
                          }
                        >
                          <input
                            type="checkbox"
                            checked={selected.includes(group.id)}
                            disabled={
                              Boolean(draft.nightDeclaration) ||
                              (selected.length === 1 &&
                                selected.includes(group.id))
                            }
                            onChange={(event) =>
                              update({
                                nightGuests: event.target.checked
                                  ? [...selected, group.id]
                                  : selected.filter((id) => id !== group.id),
                              })
                            }
                          />
                          {group.label}
                        </label>
                      );
                    })}
                  </div>
                  <div className="help-field">
                    <label className="rp-reference-choice">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.nightDeclaration)}
                        onChange={(event) =>
                          update({
                            nightDeclaration: event.target.checked,
                            ...(event.target.checked
                              ? { nightGuests: ["adults"] }
                              : {}),
                          })
                        }
                      />
                      Déclaration de taxe de séjour
                    </label>
                    <HelpPopover
                      label="Registre de déclaration"
                      documentationHref={helpDocumentation(
                        "docs/reports.md",
                        "registre-des-séjours-à-télécharger",
                      )}
                    >
                      La synthèse distingue les nuitées taxables et exonérées. En activant
                      cette option, le registre doit être complet avant de marquer le rapport
                      prêt ou de confirmer sa transmission.
                    </HelpPopover>
                  </div>
                  {draft.nightDeclaration && (
                    <ReportNightRegistrationSettings
                      properties={state.properties.filter((property) =>
                        draft.propertyIds.includes(property.id),
                      )}
                      overrides={draft.nightRegistrations}
                      onChange={(nightRegistrations) =>
                        update({ nightRegistrations })
                      }
                      disabled={saving || workspace.loading}
                      refresh={workspace.refresh}
                    />
                  )}
                  <div className="help-field">
                    <label className="rp-reference-choice">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.nightReference)}
                        disabled={Boolean(base?.nightReference)}
                        onChange={(event) =>
                          update({ nightReference: event.target.checked })
                        }
                      />
                      Rapport de référence dans Réservations
                    </label>
                    <HelpPopover
                      label="Rapport de référence"
                      documentationHref={helpDocumentation(
                        "docs/reports.md",
                        "rappels-dans-réservations",
                      )}
                    >
                      Ce rapport alimente le macaron « À déclarer ». Pour changer de
                      référence, sélectionnez cette option dans un autre rapport de nuitées.
                    </HelpPopover>
                  </div>
                  {state.nightSettingsWarnings?.length ? (
                    <p className="rp-field-help">
                      Anciennes exclusions à vérifier :{" "}
                      {state.nightSettingsWarnings.join(", ")}. Ces libellés ne
                      correspondent pas à des sources de réservation et n’ont
                      pas été convertis automatiquement.
                    </p>
                  ) : null}
                </fieldset>
              )}
              <fieldset
                className="rp-choice-fieldset"
                id="rp-report-categories"
                tabIndex={-1}
              >
                <legend>
                  {draft.kind === "tourist"
                    ? "Données retenues"
                    : "Catégories de recettes"}
                  <HelpPopover
                    label="Données retenues"
                    documentationHref={helpDocumentation(
                      "docs/reports.md",
                      "sources-et-calculs",
                    )}
                  >
                    {draft.kind === "tourist"
                      ? draft.nightDeclaration
                        ? "Le rapport compte les adultes taxables par nuit, après les exonérations enregistrées. La synthèse détaille les autres occupants et la taxe collectée."
                        : `Le rapport compte les occupants sélectionnés par nuit : ${nightGuestGroupsLabel(draft.nightGuests).toLocaleLowerCase("fr")}. Il ne calcule pas un montant de taxe.`
                      : "Une même recette peut alimenter plusieurs rapports."}
                  </HelpPopover>
                </legend>
                <div className="rp-category-choices">
                  {REPORT_CATEGORIES.filter(
                    (category) =>
                      (draft.kind !== "tourist" ||
                        category.id === "accommodation") &&
                      (draft.kind !== "social" ||
                        category.id !== "tourist_tax"),
                  ).map((category) => (
                    <label
                      key={category.id}
                      className={
                        draft.categories.includes(category.id)
                          ? "is-selected"
                          : ""
                      }
                    >
                      <input
                        type="checkbox"
                        checked={draft.categories.includes(category.id)}
                        onChange={(event) =>
                          update({
                            categories: event.target.checked
                              ? [...draft.categories, category.id]
                              : draft.categories.filter(
                                  (id) => id !== category.id,
                                ),
                          })
                        }
                      />
                      {category.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </section>
            <section className="rp-panel rp-editor-section">
              <div className="rp-section-title">
                <span>03</span>
                <div>
                  <h2>Période et date de référence</h2>
                </div>
              </div>
              <label className="rp-field">
                Périodicité
                <select
                  value={draft.cadence}
                  onChange={(event) =>
                    update({ cadence: event.target.value as ReportCadence })
                  }
                >
                  <option value="monthly">Chaque mois</option>
                  <option value="quarterly">Chaque trimestre</option>
                  <option value="yearly">Chaque année</option>
                  {draft.kind === "tourist" && (
                    <option value="broceliande">
                      Brocéliande Communauté · janvier–mai, juin–septembre,
                      octobre–décembre
                    </option>
                  )}
                </select>
              </label>
              {draft.kind !== "tourist" && draft.dateBasis === "payment" && (
                <div className="help-field">
                  <label className="rp-field">
                    Base des recettes de plateformes
                    <select
                      aria-label="Base OTA"
                      value={draft.otaAmountBasis ?? "gross"}
                      onChange={(event) =>
                        update({
                          otaAmountBasis: event.target.value as "gross" | "net",
                        })
                      }
                    >
                      <option value="gross">Brut, avant commissions</option>
                      <option value="net">
                        Net plateforme, après commissions
                      </option>
                    </select>
                    {base &&
                      (base.otaAmountBasis ?? "gross") !==
                        (draft.otaAmountBasis ?? "gross") && (
                        <span className="rp-field-help rp-basis-pending">
                          Actuellement enregistré : {reportAmountBasisLabel(base)}
                          . L’aperçu utilise votre nouveau choix. Cliquez sur «
                          Appliquer les règles » pour l’enregistrer dans le
                          rapport.
                        </span>
                      )}
                  </label>
                  <HelpPopover
                    label="Base des recettes des plateformes"
                    documentationHref={helpDocumentation(
                      "docs/reports.md",
                      "plateformes-brutnet-et-import-airbnb",
                    )}
                  >
                    Exemple : 100 € bruts − 15 € de commission = 85 € nets. Ce choix
                    s’applique aux versements dont la commission est connue. Les montants sans
                    détail restent repris tels quels.
                  </HelpPopover>
                </div>
              )}
              <fieldset className="rp-choice-fieldset">
                <legend>
                  {fixedDate
                    ? "Date de référence"
                    : "Quelle date détermine la période ?"}
                  <HelpPopover
                    label="Date de référence du rapport"
                    documentationHref={helpDocumentation(
                      "docs/reports.md",
                      "sources-et-calculs",
                    )}
                  >
                    {draft.kind === "tourist"
                      ? "Une nuitée correspond à un occupant sélectionné hébergé pendant une nuit. Les séjours à cheval sur deux mois sont répartis entre ces mois."
                      : "Ce rapport utilise la période d’encaissement de chaque règlement. Les rapports internes proposent aussi la date d’arrivée du séjour."}
                  </HelpPopover>
                </legend>
                {fixedDate ? (
                  <p className="rp-date-fixed">
                    <strong>
                      {draft.kind === "social"
                        ? "Date du paiement reçu"
                        : "Date des nuitées"}
                    </strong>
                  </p>
                ) : (
                  <div className="rp-radio-choices">
                    {[
                      {
                        id: "payment" as const,
                        label: "Date du paiement reçu",
                        text: "L’opération apparaît dans le mois du paiement.",
                      },
                      {
                        id: "stay" as const,
                        label:
                          draft.kind === "tourist"
                            ? "Date des nuitées"
                            : "Date d’arrivée",
                        text:
                          draft.kind === "tourist"
                            ? "Les nuitées sont réparties dans chaque mois du séjour."
                            : "Le montant du séjour apparaît dans le mois de l’arrivée.",
                      },
                    ]
                      .filter(
                        (choice) =>
                          (draft.kind !== "tourist" || choice.id === "stay") &&
                          (draft.kind !== "social" || choice.id === "payment"),
                      )
                      .map((choice) => (
                        <label
                          key={choice.id}
                          className={
                            draft.dateBasis === choice.id ? "is-selected" : ""
                          }
                        >
                          <input
                            type="radio"
                            name="dateBasis"
                            checked={draft.dateBasis === choice.id}
                            onChange={() => update({ dateBasis: choice.id })}
                          />
                          <span>
                            <strong>{choice.label}</strong>
                            <small>{choice.text}</small>
                          </span>
                        </label>
                      ))}
                  </div>
                )}
                {draft.kind !== "social" && draft.kind !== "tourist" ? (
                  <div className="rp-date-example">
                    <strong>
                      Exemple : paiement le 25 octobre, arrivée le 2 novembre
                    </strong>
                    <dl>
                      <div
                        className={
                          draft.dateBasis === "payment" ? "is-selected" : ""
                        }
                      >
                        <dt>Date du paiement reçu</dt>
                        <dd>Rapport d’octobre</dd>
                      </div>
                      <div
                        className={
                          draft.dateBasis === "stay" ? "is-selected" : ""
                        }
                      >
                        <dt>Date d’arrivée</dt>
                        <dd>Rapport de novembre</dd>
                      </div>
                    </dl>
                    <p>
                      Le choix « Date d’arrivée » rattache le montant prévu du
                      séjour au mois de l’arrivée. Le choix « Date du paiement
                      reçu » utilise uniquement les règlements enregistrés.
                    </p>
                  </div>
                ) : null}
              </fieldset>
            </section>
          </div>
          <aside className="rp-editor-preview" aria-label="Aperçu du rapport">
            <div className="rp-preview-card">
              <div className="rp-preview-card__top">
                <h2>{draft.name || "Rapport"}</h2>
                <ReportBadge tone="primary">En direct</ReportBadge>
              </div>
              <p className="rp-muted">
                {getReportPeriod(month, draft.cadence).label} ·{" "}
                {recipient ||
                  (draft.kind === "social"
                    ? "Exploitant à renseigner"
                    : "Destinataire")}
              </p>
              <div
                className="rp-preview-value"
                aria-live="polite"
                aria-atomic="true"
              >
                <span className="rp-overline">
                  {reportTotalLabel(draft, result)}
                </span>
                {formatReportValue(draft, result.total)}
              </div>
              <ReportPlatformAmounts report={draft} result={result} />
              <p className="rp-muted">
                {result.includedCount} opération
                {result.includedCount > 1 ? "s" : ""} incluse
                {result.includedCount > 1 ? "s" : ""}
                {result.reviewCount
                  ? ` · ${result.reviewCount} à vérifier`
                  : ""}
              </p>
              <div className="rp-rule-summary">
                <ReportIcon name="filter" />
                <p>
                  {draft.kind === "tourist" ? "Nuitées" : "Recettes"} de{" "}
                  <strong>
                    {draft.propertyIds.length} logement
                    {draft.propertyIds.length > 1 ? "s" : ""}
                  </strong>
                  ,{" "}
                  {draft.dateBasis === "payment"
                    ? "selon les encaissements"
                    : draft.kind === "tourist"
                      ? "selon les nuits occupées"
                      : "selon le début des séjours"}
                  , avec{" "}
                  {draft.categories.length
                    ? draft.categories
                        .map(categoryLabel)
                        .join(", ")
                        .toLocaleLowerCase("fr")
                    : "aucune catégorie sélectionnée"}
                  . Sources : {reportBookingSourcesLabel(draft)}.
                </p>
              </div>
              <dl className="rp-preview-facts">
                {draft.managerId && (
                  <div>
                    <dt>Gestionnaire</dt>
                    <dd>
                      {state.managers?.find(
                        (manager) => manager.id === draft.managerId,
                      )?.name ?? "À vérifier"}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Périodicité</dt>
                  <dd>{cadenceLabel(draft.cadence)}</dd>
                </div>
                <div>
                  <dt>Hors périmètre</dt>
                  <dd>
                    {result.excludedCount} opération
                    {result.excludedCount > 1 ? "s" : ""}
                  </dd>
                </div>
                <div>
                  <dt>À vérifier</dt>
                  <dd>
                    {result.reviewCount} opération
                    {result.reviewCount > 1 ? "s" : ""}
                  </dd>
                </div>
              </dl>
              <AccommodationBreakdown report={draft} result={result} />
              {changed && (
                <div className="rp-impact" aria-live="polite">
                  <strong>{base ? "Effet du brouillon" : "Sélection"}</strong>
                  <span>
                    {additions} opération{additions > 1 ? "s" : ""} ajoutée
                    {additions > 1 ? "s" : ""}
                    {removals
                      ? ` · ${removals} retirée${removals > 1 ? "s" : ""}`
                      : ""}
                  </span>
                  {base && (
                    <b>
                      {difference > 0 ? "+" : ""}
                      {formatReportValue(draft, difference)} sur cette période
                    </b>
                  )}
                </div>
              )}
              <details className="rp-preview-lines">
                <summary>Voir les opérations incluses</summary>
                {result.rows
                  .filter((row) => row.status === "included")
                  .map((row) => (
                    <div key={row.id}>
                      <span>
                        {row.guest}
                        <small>
                          {propertyName(row.propertyId)} ·{" "}
                          {categoryLabel(row.category)}
                        </small>
                      </span>
                      <strong>{formatReportValue(draft, row.value)}</strong>
                    </div>
                  ))}
                {!result.includedCount && (
                  <p>Aucune opération incluse pour ces choix.</p>
                )}
              </details>
            </div>
            <div className="rp-preview-note">
              <ReportIcon name="info" />
              <p>
                Ces choix s’appliquent au calcul courant. Les copies dont la
                transmission a été confirmée sont conservées.
              </p>
            </div>
          </aside>
        </div>
        <div className="rp-editor-actions">
          {error && (
            <p className="rp-form-error" role="alert">
              {error}
            </p>
          )}
          <span className="rp-muted">
            {base ? "Brouillon non appliqué." : "Brouillon de création."}
          </span>
          {base && (
            <button
              type="button"
              className="rp-button rp-button--danger"
              disabled={saving}
              onClick={() => setDeleting(true)}
            >
              Supprimer le rapport
            </button>
          )}
          <Link
            className="rp-button rp-button--secondary"
            to={href(base ? `/${base.id}` : "")}
          >
            Fermer le brouillon
          </Link>
          <button type="submit" className="rp-button" disabled={saving}>
            <ReportIcon name="check" />
            {base ? "Appliquer les règles" : "Créer ce rapport"}
          </button>
        </div>
      </form>
      {deleting && base && (
        <ReportDialog
          title="Supprimer ce rapport ?"
          onClose={() => setDeleting(false)}
        >
          <p>
            « {base.name} » sera retiré des rapports à traiter. Ses corrections
            et sa préparation seront supprimées pour toutes les périodes.
          </p>
          {hasConfirmedCopy && (
            <p>
              Les copies confirmées resteront consultables dans « Rapports
              retirés », avec leurs exports et les reversements associés.
            </p>
          )}
          {workspaceError && (
            <p className="rp-form-error" role="alert">
              {workspaceError}
            </p>
          )}
          <div className="rp-dialog__actions">
            <button
              type="button"
              className="rp-button rp-button--secondary"
              onClick={() => setDeleting(false)}
            >
              Annuler
            </button>
            <button
              type="button"
              className="rp-button rp-button--danger"
              disabled={saving}
              onClick={async () => {
                if (!(await mutate({ type: "delete", reportId: base.id })))
                  return;
                setDraft(draftKey, null);
                setDeleting(false);
                notify("Rapport supprimé.");
                navigate(href());
              }}
            >
              Supprimer le rapport
            </button>
          </div>
        </ReportDialog>
      )}
      {choosingTemplate && (
        <ReportDialog
          title="Choisir un autre modèle"
          onClose={() => setChoosingTemplate(false)}
          wide
        >
          <p>
            Le modèle choisi remplacera les réglages de ce nouveau brouillon.
          </p>
          {templates}
        </ReportDialog>
      )}
    </>
  );
}

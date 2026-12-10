import { useEffect, useState, type FormEvent } from "react";
import {
  AUTOMATIC_PAYMENT_PLATFORMS,
  BOOKING_CHANNEL_TEMPLATES,
  bookingChannelMatchKey,
  defaultBookingChannelLabel,
  otaRate,
  type BookingChannel,
  type BookingChannelsResponse,
  type BookingChannelUpdate,
  type OtaChannel,
  type TouristTaxCollectionRule,
} from "@contrats/shared";
import { apiFetch, isApiError } from "../../utils/api";
import {
  canCurrentUserViewAmounts,
  canCurrentUserWritePage,
} from "../../utils/auth";
import HelpPopover from "../shared/HelpPopover";
import helpDocumentation from "../shared/helpDocumentation";
import BookingChannelCalendars from "./BookingChannelCalendars";
import OtaChannelSettings from "./OtaChannelSettings";
import "./bookingChannelSettings.css";

const endpoint = "/settings/booking-channels";
const systemOrigins = new Set(["Direct", "Autre", "À préciser"]);
const templates = [
  ...BOOKING_CHANNEL_TEMPLATES,
  "Expedia",
  "Leboncoin",
  "Tripadvisor",
];
const collectors = {
  host: "Gestionnaire",
  platform: "Plateforme",
  unknown: "À préciser",
};
const taxPrices = {
  gite: "Selon le gîte",
  included: "Taxe comprise",
  excluded: "Taxe non comprise",
};
const priceBases = {
  unknown: "À préciser",
  gross: "Brut, avant commission",
  net: "Net, après commission",
};
const percent = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const displayDate = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long",
  timeZone: "UTC",
});
const getSaveError = (reason: unknown) => {
  if (
    isApiError(reason) &&
    reason.payload.details &&
    typeof reason.payload.details === "object"
  ) {
    const details = reason.payload.details as {
      formErrors?: string[];
      fieldErrors?: Record<string, string[]>;
    };
    const messages = [
      ...(details.formErrors ?? []),
      ...Object.values(details.fieldErrors ?? {}).flat(),
    ];
    if (messages.length) return [...new Set(messages)].join(" ");
  }
  return reason instanceof Error
    ? reason.message
    : "Enregistrement impossible.";
};
const usesAutomaticPaymentDefault = (key: string) =>
  (AUTOMATIC_PAYMENT_PLATFORMS as readonly string[]).includes(key);
const emptyPayment = (
  channel: BookingChannel,
  automatic: boolean,
): OtaChannel => ({
  name: channel.key,
  automatic: usesAutomaticPaymentDefault(channel.key) && automatic,
  rates: [],
  storedPriceBasis: "unknown",
  rateDateBasis: "payment",
});

export default function BookingChannelSettings({
  icalEnabled,
}: {
  icalEnabled: boolean;
}) {
  const [data, setData] = useState<BookingChannelsResponse | null>(null);
  const [selected, setSelected] = useState("Airbnb");
  const [panel, setPanel] = useState<"add" | "edit" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const writable = canCurrentUserWritePage("settings");
  const canEditPayments = canCurrentUserViewAmounts();
  const channel = data?.channels.find(({ key }) => key === selected);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch<BookingChannelsResponse>(endpoint, { signal: controller.signal })
      .then(setData)
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, []);

  const save = async (action: () => Promise<void>, message: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setPanel(null);
      setNotice(message);
    } catch (reason) {
      setError(getSaveError(reason));
    } finally {
      setBusy(false);
    }
  };
  const select = (key: string) => {
    setSelected(key);
    setPanel(null);
    setNotice("");
    setError("");
  };

  if (!data)
    return (
      <p role={error ? "alert" : "status"}>
        {error || "Chargement des canaux…"}
      </p>
    );

  const changeChannel = async (
    key: string,
    input: Omit<BookingChannelUpdate, "revision">,
  ) => {
    const saved = await apiFetch<BookingChannelsResponse>(
      `${endpoint}/${encodeURIComponent(key)}`,
      {
        method: "PUT",
        json: { ...input, revision: data.revision },
      },
    );
    setData(saved);
  };

  return (
    <section
      className="settings-cluster booking-channels"
      aria-labelledby="booking-channels-title"
    >
      <header className="settings-cluster__header">
        <div>
          <div className="settings-cluster__eyebrow">Hébergements</div>
          <h1 className="settings-cluster__title" id="booking-channels-title">
            Canaux de réservation
            <HelpPopover
              label="Canaux de réservation"
              documentationHref={helpDocumentation(
                "docs/booking-payments.md",
                "origine-et-règlements-de-la-réservation",
              )}
            >
              Un canal est une origine de réservation. Son nom et sa couleur
              peuvent évoluer tout en conservant ses réservations et ses
              connexions.
            </HelpPopover>
          </h1>
        </div>
        {writable ? (
          <button
            className="primary"
            type="button"
            disabled={busy}
            onClick={() => {
              setPanel("add");
              setError("");
              setNotice("");
            }}
          >
            Ajouter un canal
          </button>
        ) : null}
      </header>
      {error ? (
        <p className="note" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="note note--success" role="status">
          {notice}
        </p>
      ) : null}
      <div className="booking-channels__layout">
        <nav
          className="card settings-card booking-channels__list"
          aria-label="Liste des canaux"
        >
          <h2>Canaux</h2>
          {data.channels.map((item) => (
            <button
              type="button"
              key={item.key}
              aria-current={
                item.key === selected && panel !== "add" ? "true" : undefined
              }
              disabled={busy}
              onClick={() => select(item.key)}
            >
              <span
                className="booking-channels__swatch"
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              <span>{item.label}</span>
              {item.archived ? <small>Archivé</small> : null}
            </button>
          ))}
        </nav>
        <div className="booking-channels__detail">
          {panel === "add" ? (
            <AddBookingChannel
              channels={data.channels}
              busy={busy}
              onCancel={() => setPanel(null)}
              onAdd={(label) =>
                void save(async () => {
                  const result = await apiFetch<
                    BookingChannelsResponse & { key: string }
                  >(endpoint, { method: "POST", json: { label } });
                  setData(result);
                  setSelected(result.key);
                }, "Canal ajouté.")
              }
              onReactivate={(item) =>
                void save(async () => {
                  await changeChannel(item.key, {
                    label: item.label,
                    color: item.color,
                    archived: false,
                    tax: taxFields(item.tax),
                  });
                  setSelected(item.key);
                }, "Canal réactivé.")
              }
            />
          ) : channel ? (
            <>
              <header className="card settings-card booking-channels__heading">
                <h2>
                  <span
                    className="booking-channels__swatch"
                    style={{ backgroundColor: channel.color }}
                    aria-hidden="true"
                  />
                  {channel.label}{" "}
                  <small>{channel.archived ? "Archivé" : "Actif"}</small>
                </h2>
                {writable && panel !== "edit" ? (
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => {
                      setPanel("edit");
                      setError("");
                      setNotice("");
                    }}
                  >
                    Modifier les réglages
                  </button>
                ) : null}
              </header>
              {panel === "edit" ? (
                <EditBookingChannel
                  key={`edit-${channel.key}`}
                  channel={channel}
                  automatic={data.automaticPlatformPayments}
                  busy={busy}
                  canEditPayments={canEditPayments}
                  onCancel={() => setPanel(null)}
                  onSave={(input) =>
                    void save(
                      () => changeChannel(channel.key, input),
                      "Réglages du canal enregistrés.",
                    )
                  }
                />
              ) : (
                <BookingChannelSummary
                  channel={channel}
                  automatic={data.automaticPlatformPayments}
                  showAmounts={canEditPayments}
                />
              )}
              {icalEnabled && !systemOrigins.has(channel.key) ? (
                <BookingChannelCalendars key={channel.key} channel={channel} />
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function AddBookingChannel({
  channels,
  busy,
  onCancel,
  onAdd,
  onReactivate,
}: {
  channels: BookingChannel[];
  busy: boolean;
  onCancel: () => void;
  onAdd: (label: string) => void;
  onReactivate: (channel: BookingChannel) => void;
}) {
  const [template, setTemplate] = useState("");
  const [name, setName] = useState("");
  const existing = (value: string) =>
    channels.find(({ key, label }) =>
      [key, label].some(
        (item) =>
          bookingChannelMatchKey(item) === bookingChannelMatchKey(value),
      ),
    );
  const archived = template ? existing(template) : null;
  return (
    <form
      className="card settings-card booking-channels__form"
      onSubmit={(event) => {
        event.preventDefault();
        if (archived?.archived) onReactivate(archived);
        else
          onAdd(template ? defaultBookingChannelLabel(template) : name.trim());
      }}
    >
      <h2>Ajouter un canal</h2>
      <label className="field">
        Modèle
        <select
          value={template}
          onChange={(event) => setTemplate(event.target.value)}
          disabled={busy}
        >
          <option value="">Canal personnalisé</option>
          {templates.map((value) => {
            const item = existing(value);
            return (
              <option
                key={value}
                value={value}
                disabled={Boolean(item && !item.archived)}
              >
                {item?.label ?? defaultBookingChannelLabel(value)}
                {item ? (item.archived ? " · Archivé" : " · Déjà actif") : ""}
              </option>
            );
          })}
        </select>
      </label>
      {!template ? (
        <label className="field">
          Nom du canal
          <input
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={busy}
          />
        </label>
      ) : null}
      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>
          {archived ? "Réactiver" : "Ajouter"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Annuler
        </button>
      </div>
    </form>
  );
}

const taxFields = ({ collector, price }: TouristTaxCollectionRule) => ({
  collector,
  price,
});

function EditBookingChannel({
  channel,
  automatic,
  busy,
  canEditPayments,
  onSave,
  onCancel,
}: {
  channel: BookingChannel;
  automatic: boolean;
  busy: boolean;
  canEditPayments: boolean;
  onSave: (value: Omit<BookingChannelUpdate, "revision">) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(channel.label);
  const [color, setColor] = useState(channel.color);
  const [archived, setArchived] = useState(channel.archived);
  const [tax, setTax] = useState(taxFields(channel.tax));
  const [payment, setPayment] = useState(
    () => channel.payment ?? emptyPayment(channel, automatic),
  );
  const [paymentChanged, setPaymentChanged] = useState(false);
  const isSystem = systemOrigins.has(channel.key);
  const paymentEnabled =
    Boolean(channel.payment) ||
    usesAutomaticPaymentDefault(channel.key) ||
    paymentChanged;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave({
      label,
      color,
      archived,
      tax,
      ...(paymentChanged && canEditPayments ? { payment } : {}),
    });
  };
  return (
    <form
      className="card settings-card booking-channels__form"
      onSubmit={submit}
    >
      <h3>Modifier les réglages</h3>
      <fieldset disabled={busy} className="booking-channels__fields">
        <label className="field">
          Nom du canal
          <input
            required
            maxLength={100}
            value={label}
            readOnly={isSystem}
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>
        <label className="field">
          Couleur du calendrier
          <input
            type="color"
            value={color}
            onChange={(event) => setColor(event.target.value)}
          />
        </label>
        {!isSystem ? (
          <div className="help-field">
            <label className="field">
              Statut
              <select
                value={archived ? "archived" : "active"}
                onChange={(event) =>
                  setArchived(event.target.value === "archived")
                }
              >
                <option value="active">Actif</option>
                <option value="archived">Archivé</option>
              </select>
            </label>
            <HelpPopover label="Archivage">
              Un canal archivé reste associé aux anciennes réservations et à ses
              calendriers. Il disparaît des nouveaux choix d’origine.
            </HelpPopover>
          </div>
        ) : null}
      </fieldset>
      {!isSystem && canEditPayments ? (
        paymentEnabled ? (
          <OtaChannelSettings
            channel={payment}
            disabled={busy}
            onChange={(value) => {
              setPayment(value);
              setPaymentChanged(true);
            }}
          />
        ) : (
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => setPaymentChanged(true)}
          >
            Configurer les règlements de plateforme
          </button>
        )
      ) : null}
      <fieldset disabled={busy} className="booking-channels__fields">
        <legend>
          Taxe de séjour{" "}
          <HelpPopover
            label="Taxe de séjour par canal"
            documentationHref={helpDocumentation(
              "docs/tourist-tax.md",
              "séjours-et-documents",
            )}
          >
            Ces valeurs préremplissent les nouvelles réservations et les
            imports. Le barème se règle dans la fiche du gîte.
          </HelpPopover>
        </legend>
        <label className="field">
          Collecteur
          <select
            value={tax.collector}
            onChange={(event) =>
              setTax({
                ...tax,
                collector: event.target.value as typeof tax.collector,
              })
            }
          >
            {Object.entries(collectors).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Taxe dans le prix saisi ou importé
          <select
            value={tax.price}
            onChange={(event) =>
              setTax({ ...tax, price: event.target.value as typeof tax.price })
            }
          >
            {Object.entries(taxPrices).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </fieldset>
      <div className="actions">
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "Enregistrement…" : "Enregistrer"}
        </button>
        <button
          className="secondary"
          type="button"
          disabled={busy}
          onClick={onCancel}
        >
          Annuler
        </button>
      </div>
    </form>
  );
}

function BookingChannelSummary({
  channel,
  automatic,
  showAmounts,
}: {
  channel: BookingChannel;
  automatic: boolean;
  showAmounts: boolean;
}) {
  const payment = channel.payment;
  const currentRate =
    payment && showAmounts
      ? otaRate(payment, new Date().toISOString().slice(0, 10))
      : undefined;
  const platformPayment = payment || usesAutomaticPaymentDefault(channel.key);
  return (
    <section className="card settings-card booking-channels__summary">
      <h3>Règlements et taxe de séjour</h3>
      <dl>
        {!systemOrigins.has(channel.key) && showAmounts && platformPayment ? (
          <>
            <div>
              <dt>Commission</dt>
              <dd>
                {currentRate
                  ? `${percent.format(currentRate.percent)} % depuis le ${displayDate.format(new Date(currentRate.effectiveFrom))}`
                  : "Aucun taux en vigueur"}
              </dd>
            </div>
            <div>
              <dt>Base de commission</dt>
              <dd>
                {payment?.commissionScope === "accommodation"
                  ? "Hébergement seul"
                  : "Hébergement et options"}
              </dd>
            </div>
            <div>
              <dt>Prix enregistré</dt>
              <dd>{priceBases[payment?.storedPriceBasis ?? "unknown"]}</dd>
            </div>
            <div>
              <dt>Suivi des versements</dt>
              <dd>
                {(payment?.automatic ?? automatic)
                  ? "Hébergement considéré réglé à 18 h le jour de l’arrivée"
                  : "Suivi manuel"}
              </dd>
            </div>
          </>
        ) : null}
        <div>
          <dt>Collecteur de la taxe de séjour</dt>
          <dd>{collectors[channel.tax.collector]}</dd>
        </div>
        <div>
          <dt>Taxe dans le prix</dt>
          <dd>{taxPrices[channel.tax.price]}</dd>
        </div>
      </dl>
    </section>
  );
}

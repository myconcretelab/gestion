import HelpPopover from "./shared/HelpPopover";
import {
  calculateQuoteProposal,
  quoteDocumentSchema,
  quoteReadySchema,
  type QuoteDocument,
  type QuoteProposal,
  type QuoteStay,
  type QuoteItem,
  type QuoteDiscount,
} from "@contrats/shared";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { apiFetch } from "../utils/api";
import { formatEuro } from "../utils/format";
import type { Gite } from "../utils/types";
import { nightsBetweenInputs } from "./shared/rentalForm";
import { useDocumentGites } from "./shared/documentFormShared";
import "./quotes.css";

type SavedQuote = {
  id: string;
  numero_devis: string;
  status: string;
  selected_proposal_id: string | null;
  created_at: string;
  updated_at: string;
  content: QuoteDocument;
  proposals_summary: { id: string; title: string; total_cents: number }[];
};
type CatalogItem = {
  id: string;
  label: string;
  unit: string;
  unit_price: number | string;
  active: boolean;
};
const uid = () => crypto.randomUUID();
const money = (cents: number) => formatEuro(cents / 100);
const emptyDiscount = (): QuoteDiscount => ({ mode: "amount", value: 0 });
const emptyProposal = (index: number): QuoteProposal => ({
  id: uid(),
  title: `Proposition ${index}`,
  description: "",
  stays: [],
  items: [],
  discount: emptyDiscount(),
});
const emptyDocument = (): QuoteDocument => ({
  customer_name: "",
  customer_email: "",
  customer_address: "",
  customer_phone: "",
  valid_until: null,
  introduction: "",
  conditions: "",
  proposals: [emptyProposal(1)],
});
const quoteStatus: Record<string, string> = {
  draft: "Brouillon",
  sent: "Envoyé",
  accepted: "Accepté",
  declined: "Refusé",
};
const dateLabel = (value: string) =>
  value
    ? new Intl.DateTimeFormat("fr-FR").format(new Date(`${value}T00:00:00Z`))
    : "—";
const optionPresets = [
  {
    key: "draps",
    label: "Draps",
    price: "options_draps_par_lit",
    quantity: "lit",
  },
  {
    key: "linge_toilette",
    label: "Linge de toilette",
    price: "options_linge_toilette_par_personne",
    quantity: "personne",
  },
  {
    key: "menage",
    label: "Ménage",
    price: "options_menage_forfait",
    quantity: "forfait",
  },
  {
    key: "depart_tardif",
    label: "Départ tardif",
    price: "options_depart_tardif_forfait",
    quantity: "forfait",
  },
  {
    key: "chiens",
    label: "Animal par nuit",
    price: "options_chiens_forfait",
    quantity: "animal × nuit",
  },
] as const;

function DiscountEditor({
  value,
  onChange,
  label,
}: {
  value: QuoteDiscount;
  onChange: (value: QuoteDiscount) => void;
  label: string;
}) {
  return (
    <div className="quote-discount">
      <label>
        {label}
        <input
          type="number"
          min="0"
          step="0.01"
          value={value.value}
          onChange={(event) =>
            onChange({ ...value, value: Number(event.target.value) || 0 })
          }
        />
      </label>
      <select
        aria-label={`Type de ${label.toLowerCase()}`}
        value={value.mode}
        onChange={(event) =>
          onChange({
            ...value,
            mode: event.target.value as QuoteDiscount["mode"],
          })
        }
      >
        <option value="amount">€</option>
        <option value="percent">%</option>
      </select>
    </div>
  );
}

function StayEditor({
  stay,
  gites,
  onChange,
  onRemove,
}: {
  stay: QuoteStay;
  gites: Gite[];
  onChange: (stay: QuoteStay) => void;
  onRemove: () => void;
}) {
  const gite = gites.find((item) => item.id === stay.gite_id);
  const nights = nightsBetweenInputs(stay.date_start, stay.date_end);
  const toggleOption = (preset: (typeof optionPresets)[number]) => {
    const exists = stay.options.some((option) => option.label === preset.label);
    if (exists)
      return onChange({
        ...stay,
        options: stay.options.filter((option) => option.label !== preset.label),
      });
    const quantity = preset.key === "chiens" ? Math.max(1, nights ?? 1) : 1;
    onChange({
      ...stay,
      options: [
        ...stay.options,
        {
          id: uid(),
          label: preset.label,
          quantity,
          unit_price: Number(gite?.[preset.price] ?? 0),
          offered: false,
        },
      ],
    });
  };
  return (
    <div className="quote-line-card">
      <div className="quote-line-card__title">
        <strong>Séjour · {gite?.nom ?? stay.gite_name}</strong>
        <button className="text-button" type="button" onClick={onRemove}>
          Retirer
        </button>
      </div>
      <div className="quote-form-grid">
        <label>
          Gîte
          <select
            value={stay.gite_id}
            onChange={(event) => {
              const selected = gites.find(
                (item) => item.id === event.target.value,
              );
              onChange({
                ...stay,
                gite_id: event.target.value,
                gite_name: selected?.nom ?? "Gîte",
                nightly_price: Number(selected?.prix_nuit_basse_saison ?? 0),
                tourist_tax_per_adult_night: Number(
                  selected?.taxe_sejour_par_personne_par_nuit ?? 0,
                ),
                options: [],
              });
            }}
          >
            {gites.map((item) => (
              <option key={item.id} value={item.id}>
                {item.nom}
              </option>
            ))}
          </select>
        </label>
        <label>
          Arrivée
          <input
            type="date"
            value={stay.date_start}
            onChange={(event) =>
              onChange({ ...stay, date_start: event.target.value })
            }
          />
        </label>
        <label>
          Départ
          <input
            type="date"
            min={stay.date_start || undefined}
            value={stay.date_end}
            onChange={(event) =>
              onChange({ ...stay, date_end: event.target.value })
            }
          />
        </label>
        <label>
          Prix par nuit
          <input
            type="number"
            min="0"
            step="0.01"
            value={stay.nightly_price}
            onChange={(event) =>
              onChange({
                ...stay,
                nightly_price: Number(event.target.value) || 0,
              })
            }
          />
        </label>
        <label>
          Adultes
          <input
            type="number"
            min="1"
            max={gite?.capacite_max ?? 100}
            value={stay.adults}
            onChange={(event) =>
              onChange({ ...stay, adults: Number(event.target.value) || 1 })
            }
          />
        </label>
        <label>
          Enfants
          <input
            type="number"
            min="0"
            max={gite?.capacite_max ?? 100}
            value={stay.children}
            onChange={(event) =>
              onChange({ ...stay, children: Number(event.target.value) || 0 })
            }
          />
        </label>
        <label>
          Taxe de séjour / adulte / nuit
          <input
            type="number"
            min="0"
            step="0.01"
            value={stay.tourist_tax_per_adult_night}
            onChange={(event) =>
              onChange({
                ...stay,
                tourist_tax_per_adult_night: Number(event.target.value) || 0,
              })
            }
          />
        </label>
      </div>
      <p className="field-hint">
        {nights
          ? `${nights} nuit${nights > 1 ? "s" : ""} · ${money(Math.round(nights * stay.nightly_price * 100))} avant remise et options`
          : "Choisissez des dates pour calculer le séjour."}
      </p>
      <DiscountEditor
        label="Remise séjour"
        value={stay.discount}
        onChange={(discount) => onChange({ ...stay, discount })}
      />
      <div className="quote-options">
        <span className="quote-options__label">Options du séjour</span>
        <div className="quote-option-picks">
          {optionPresets.map((preset) => {
            const selected = stay.options.some(
              (option) => option.label === preset.label,
            );
            return (
              <button
                key={preset.key}
                type="button"
                aria-pressed={selected}
                className={
                  selected
                    ? "quote-option-pick is-selected"
                    : "quote-option-pick"
                }
                onClick={() => toggleOption(preset)}
              >
                {selected ? "✓ " : "+ "}
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>
      {stay.options.map((option) => (
        <div className="quote-option-row" key={option.id}>
          <strong>{option.label}</strong>
          <label>
            Quantité
            <input
              type="number"
              min="1"
              step="1"
              value={option.quantity}
              onChange={(event) =>
                onChange({
                  ...stay,
                  options: stay.options.map((row) =>
                    row.id === option.id
                      ? { ...row, quantity: Number(event.target.value) || 1 }
                      : row,
                  ),
                })
              }
            />
          </label>
          <label>
            Prix unitaire
            <input
              type="number"
              min="0"
              step="0.01"
              value={option.unit_price}
              onChange={(event) =>
                onChange({
                  ...stay,
                  options: stay.options.map((row) =>
                    row.id === option.id
                      ? { ...row, unit_price: Number(event.target.value) || 0 }
                      : row,
                  ),
                })
              }
            />
          </label>
          <label className="quote-check">
            <input
              type="checkbox"
              checked={option.offered}
              onChange={(event) =>
                onChange({
                  ...stay,
                  options: stay.options.map((row) =>
                    row.id === option.id
                      ? { ...row, offered: event.target.checked }
                      : row,
                  ),
                })
              }
            />
            Offert
          </label>
        </div>
      ))}
    </div>
  );
}

function ItemEditor({
  item,
  onChange,
  onRemove,
}: {
  item: QuoteItem;
  onChange: (item: QuoteItem) => void;
  onRemove: () => void;
}) {
  return (
    <div className="quote-line-card">
      <div className="quote-line-card__title">
        <strong>Article ou prestation</strong>
        <button className="text-button" type="button" onClick={onRemove}>
          Retirer
        </button>
      </div>
      <div className="quote-form-grid">
        <label className="quote-wide">
          Libellé
          <input
            value={item.label}
            maxLength={200}
            onChange={(event) =>
              onChange({ ...item, label: event.target.value })
            }
          />
        </label>
        <label>
          Quantité
          <input
            type="number"
            min="0.001"
            step="0.001"
            value={item.quantity}
            onChange={(event) =>
              onChange({ ...item, quantity: Number(event.target.value) || 1 })
            }
          />
        </label>
        <label>
          Unité
          <input
            value={item.unit}
            onChange={(event) =>
              onChange({ ...item, unit: event.target.value })
            }
          />
        </label>
        <label>
          Prix unitaire TTC
          <input
            type="number"
            min="0"
            step="0.01"
            value={item.unit_price}
            onChange={(event) =>
              onChange({ ...item, unit_price: Number(event.target.value) || 0 })
            }
          />
        </label>
      </div>
      <DiscountEditor
        label="Remise ligne"
        value={item.discount}
        onChange={(discount) => onChange({ ...item, discount })}
      />
    </div>
  );
}

function Catalog({
  catalog,
  onRefresh,
}: {
  catalog: CatalogItem[];
  onRefresh: () => Promise<void>;
}) {
  const [label, setLabel] = useState("");
  const [unit, setUnit] = useState("unité");
  const [price, setPrice] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editUnit, setEditUnit] = useState("unité");
  const [editPrice, setEditPrice] = useState(0);
  const [error, setError] = useState<string | null>("");
  const save = async () => {
    try {
      setError("");
      await apiFetch("/quotes/catalog", {
        method: "POST",
        json: { label, unit, unit_price: price, active: true },
      });
      setLabel("");
      setPrice(0);
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Enregistrement impossible.",
      );
    }
  };
  const toggle = async (item: CatalogItem) => {
    try {
      setError("");
      await apiFetch(`/quotes/catalog/${item.id}`, {
        method: "PUT",
        json: {
          label: item.label,
          unit: item.unit,
          unit_price: Number(item.unit_price),
          active: !item.active,
        },
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Modification impossible.");
    }
  };
  const beginEdit = (item: CatalogItem) => {
    setEditingId(item.id);
    setEditLabel(item.label);
    setEditUnit(item.unit);
    setEditPrice(Number(item.unit_price));
  };
  const saveEdit = async (item: CatalogItem) => {
    try {
      setError("");
      await apiFetch(`/quotes/catalog/${item.id}`, {
        method: "PUT",
        json: {
          label: editLabel,
          unit: editUnit,
          unit_price: editPrice,
          active: item.active,
        },
      });
      setEditingId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Modification impossible.");
    }
  };
  return (
    <details className="card quote-catalog">
      <summary>
        Catalogue d’articles et prestations{" "}
        <span>{catalog.filter((item) => item.active).length} actifs</span>
        <HelpPopover label="Catalogue d’articles et prestations">
          Les prix copiés dans un devis restent ceux proposés à ce client.
        </HelpPopover>
      </summary>
      <div className="quote-form-grid">
        <label>
          Nom
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Ex. panier d’accueil"
          />
        </label>
        <label>
          Unité
          <input
            value={unit}
            onChange={(event) => setUnit(event.target.value)}
          />
        </label>
        <label>
          Prix TTC
          <input
            type="number"
            min="0"
            step="0.01"
            value={price}
            onChange={(event) => setPrice(Number(event.target.value) || 0)}
          />
        </label>
        <button
          type="button"
          disabled={!label.trim()}
          onClick={() => void save()}
        >
          Ajouter au catalogue
        </button>
      </div>
      {error && (
        <p role="alert" className="note">
          {error}
        </p>
      )}
      <ul className="quote-catalog-list">
        {catalog.map((item) => (
          <li key={item.id}>
            {editingId === item.id ? (
              <div className="quote-catalog-edit">
                <input
                  aria-label="Nom de l’article"
                  value={editLabel}
                  onChange={(event) => setEditLabel(event.target.value)}
                />
                <input
                  aria-label="Unité de l’article"
                  value={editUnit}
                  onChange={(event) => setEditUnit(event.target.value)}
                />
                <input
                  aria-label="Prix de l’article"
                  type="number"
                  min="0"
                  step="0.01"
                  value={editPrice}
                  onChange={(event) =>
                    setEditPrice(Number(event.target.value) || 0)
                  }
                />
                <button
                  type="button"
                  disabled={!editLabel.trim() || !editUnit.trim()}
                  onClick={() => void saveEdit(item)}
                >
                  Enregistrer
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setEditingId(null)}
                >
                  Annuler
                </button>
              </div>
            ) : (
              <>
                <span>
                  {item.label} · {formatEuro(Number(item.unit_price))} /{" "}
                  {item.unit}
                </span>
                <span className="quote-catalog-actions">
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => beginEdit(item)}
                  >
                    Modifier
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void toggle(item)}
                  >
                    {item.active ? "Masquer" : "Réactiver"}
                  </button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function QuotesListPage() {
  const [quotes, setQuotes] = useState<SavedQuote[]>([]);
  const [error, setError] = useState<string | null>("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  useEffect(() => {
    void apiFetch<SavedQuote[]>("/quotes")
      .then(setQuotes)
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Chargement impossible."),
      );
  }, []);
  const rows = quotes.filter(
    (quote) =>
      (filter === "all" || quote.status === filter) &&
      `${quote.numero_devis} ${quote.content.customer_name}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <main className="quotes-page">
      <div className="quote-page-heading">
        <div>
          <span className="quote-kicker">Documents commerciaux</span>
          <h1>Devis</h1>
          <p>
            Présentez plusieurs propositions dans un même document et suivez le
            choix du client.
          </p>
        </div>
        <Link className="quote-primary-link" to="/devis/nouveau">
          + Créer un devis
        </Link>
      </div>
      <div className="card quote-list-toolbar">
        <input
          aria-label="Rechercher un devis"
          placeholder="Rechercher un client ou un numéro"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          aria-label="Filtrer par statut"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        >
          <option value="all">Tous les statuts</option>
          {Object.entries(quoteStatus).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p role="alert" className="note">
          {error}
        </p>
      )}
      {rows.length ? (
        <div className="quote-list">
          {rows.map((quote) => (
            <Link
              className="card quote-list-row"
              to={`/devis/${quote.id}`}
              key={quote.id}
            >
              <div>
                <strong>
                  {quote.content.customer_name || "Client à renseigner"}
                </strong>
                <small>
                  {quote.numero_devis} ·{" "}
                  {dateLabel(quote.created_at.slice(0, 10))}
                </small>
              </div>
              <div className="quote-list-row__offers">
                {quote.proposals_summary.length} proposition
                {quote.proposals_summary.length > 1 ? "s" : ""} ·{" "}
                {quote.proposals_summary
                  .map((proposal) => money(proposal.total_cents))
                  .join(" / ")}
              </div>
              <span className={`quote-status quote-status--${quote.status}`}>
                {quoteStatus[quote.status] ?? quote.status}
              </span>
            </Link>
          ))}
        </div>
      ) : (
        <div className="card quote-empty">
          <h2>
            {quotes.length ? "Aucun devis trouvé" : "Votre premier devis"}
          </h2>
          <p>
            {quotes.length
              ? "Essayez un autre filtre."
              : "Créez plusieurs propositions pour laisser votre client choisir."}
          </p>
          {!quotes.length && (
            <Link className="quote-primary-link" to="/devis/nouveau">
              Créer un devis
            </Link>
          )}
        </div>
      )}
    </main>
  );
}

export function QuoteEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [document, setDocument] = useState<QuoteDocument>(emptyDocument);
  const [saved, setSaved] = useState<SavedQuote | null>(null);
  const [selectedId, setSelectedId] = useState<string>(
    document.proposals[0].id,
  );
  const [selectedGiteId, setSelectedGiteId] = useState("");
  const [error, setError] = useState<string | null>("");
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [preview, setPreview] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [loading, setLoading] = useState(Boolean(id));
  const gites = useDocumentGites({ setSelectedGiteId, setError });
  const refreshCatalog = async () => {
    setCatalog(await apiFetch<CatalogItem[]>("/quotes/catalog"));
  };
  useEffect(() => {
    void refreshCatalog().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!id) return;
    void apiFetch<SavedQuote>(`/quotes/${id}`)
      .then((row) => {
        setSaved(row);
        setDocument(row.content);
        setSelectedId(row.content.proposals[0]?.id ?? "");
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Chargement impossible."),
      )
      .finally(() => setLoading(false));
  }, [id]);
  const proposal =
    document.proposals.find((item) => item.id === selectedId) ??
    document.proposals[0];
  const calculations = useMemo(
    () =>
      document.proposals.map((item) => ({
        id: item.id,
        ...calculateQuoteProposal(item),
      })),
    [document.proposals],
  );
  const updateProposal = (next: QuoteProposal) =>
    setDocument((current) => ({
      ...current,
      proposals: current.proposals.map((item) =>
        item.id === next.id ? next : item,
      ),
    }));
  const addProposal = () => {
    if (document.proposals.length >= 8) return;
    const next = emptyProposal(document.proposals.length + 1);
    setDocument((current) => ({
      ...current,
      proposals: [...current.proposals, next],
    }));
    setSelectedId(next.id);
  };
  const duplicateProposal = () => {
    if (!proposal || document.proposals.length >= 8) return;
    const next: QuoteProposal = {
      ...structuredClone(proposal),
      id: uid(),
      title: `${proposal.title} (variante)`,
      stays: proposal.stays.map((stay) => ({
        ...stay,
        id: uid(),
        options: stay.options.map((option) => ({ ...option, id: uid() })),
      })),
      items: proposal.items.map((item) => ({ ...item, id: uid() })),
    };
    setDocument((current) => ({
      ...current,
      proposals: [...current.proposals, next],
    }));
    setSelectedId(next.id);
  };
  const removeProposal = () => {
    if (document.proposals.length <= 1 || !proposal) return;
    const next = document.proposals.filter((item) => item.id !== proposal.id);
    setDocument((current) => ({ ...current, proposals: next }));
    setSelectedId(next[0].id);
  };
  const addStay = () => {
    const gite = gites.find((item) => item.id === selectedGiteId) ?? gites[0];
    if (!gite || !proposal) return;
    const stay: QuoteStay = {
      id: uid(),
      gite_id: gite.id,
      gite_name: gite.nom,
      date_start: "",
      date_end: "",
      adults: 1,
      children: 0,
      nightly_price: Number(gite.prix_nuit_basse_saison ?? 0),
      tourist_tax_per_adult_night: Number(
        gite.taxe_sejour_par_personne_par_nuit ?? 0,
      ),
      discount: emptyDiscount(),
      options: [],
    };
    updateProposal({ ...proposal, stays: [...proposal.stays, stay] });
  };
  const addItem = (catalogItem?: CatalogItem) => {
    if (!proposal) return;
    const item: QuoteItem = {
      id: uid(),
      catalog_item_id: catalogItem?.id ?? null,
      label: catalogItem?.label ?? "",
      quantity: 1,
      unit: catalogItem?.unit ?? "unité",
      unit_price: Number(catalogItem?.unit_price ?? 0),
      discount: emptyDiscount(),
    };
    updateProposal({ ...proposal, items: [...proposal.items, item] });
  };
  const save = async () => {
    const result = quoteDocumentSchema.safeParse(document);
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? "Vérifiez le devis.");
      return;
    }
    try {
      setBusy(true);
      setError("");
      const row = await apiFetch<SavedQuote>(
        saved ? `/quotes/${saved.id}` : "/quotes",
        { method: saved ? "PUT" : "POST", json: { content: result.data } },
      );
      setSaved(row);
      setDocument(row.content);
      if (!saved) navigate(`/devis/${row.id}`, { replace: true });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Enregistrement impossible.",
      );
    } finally {
      setBusy(false);
    }
  };
  const changeStatus = async (
    status: "sent" | "accepted" | "declined",
    selectedProposalId?: string,
  ) => {
    if (!saved) return;
    try {
      setBusy(true);
      setError("");
      const row = await apiFetch<SavedQuote>(`/quotes/${saved.id}/status`, {
        method: "PATCH",
        json: { status, selected_proposal_id: selectedProposalId ?? null },
      });
      setSaved(row);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Statut impossible à modifier.",
      );
    } finally {
      setBusy(false);
    }
  };
  const duplicateQuote = async () => {
    if (!saved) return;
    try {
      setBusy(true);
      const row = await apiFetch<SavedQuote>(`/quotes/${saved.id}/duplicate`, {
        method: "POST",
      });
      navigate(`/devis/${row.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Duplication impossible.");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!showPreview) return;
    const parsed = quoteReadySchema.safeParse(document);
    if (!parsed.success) {
      setPreview("");
      setPreviewError(
        "Complétez le client et chaque proposition pour afficher l’aperçu.",
      );
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/quotes/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: parsed.data }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const result = await response.json();
          throw new Error(result.error ?? "Aperçu impossible.");
        }
        setPreview(await response.text());
        setPreviewError("");
      } catch (err) {
        if (!controller.signal.aborted)
          setPreviewError(
            err instanceof Error ? err.message : "Aperçu impossible.",
          );
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [document, showPreview]);
  if (loading)
    return (
      <main className="quotes-page">
        <p>Chargement du devis…</p>
      </main>
    );
  const locked = Boolean(saved && saved.status !== "draft");
  const dirty = Boolean(
    saved && JSON.stringify(document) !== JSON.stringify(saved.content),
  );
  const ready = quoteReadySchema.safeParse(document).success;
  return (
    <main className="quotes-page">
      <div className="quote-page-heading">
        <div>
          <Link className="quote-back" to="/devis">
            ← Tous les devis
          </Link>
          <span className="quote-kicker">
            {saved?.numero_devis ?? "Nouveau devis"}
          </span>
          <h1>{locked ? "Choix du client" : "Composer un devis"}</h1>
          <p>
            {locked
              ? "Les propositions envoyées sont conservées telles quelles."
              : "Créez plusieurs propositions. Votre client pourra choisir celle qui lui convient."}
          </p>
        </div>
        <div className="quote-top-actions">
          {saved && (
            <span className={`quote-status quote-status--${saved.status}`}>
              {quoteStatus[saved.status]}
            </span>
          )}
          {saved && ready && !dirty && (
            <a
              className="button-link"
              href={`/api/quotes/${saved.id}/pdf`}
              target="_blank"
              rel="noreferrer"
            >
              Voir le PDF
            </a>
          )}
          {saved && (
            <button
              className="secondary"
              type="button"
              disabled={busy}
              onClick={() => void duplicateQuote()}
            >
              Dupliquer
            </button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="note quote-error">
          {error}
        </p>
      )}
      <div className="quote-workspace">
        <div className="quote-main">
          <fieldset disabled={locked || busy} className="quote-edit-fieldset">
            <section className="card quote-section">
              <div className="section-title">Client et présentation</div>
              <div className="quote-form-grid">
                <label>
                  Nom du client
                  <input
                    value={document.customer_name}
                    onChange={(event) =>
                      setDocument({
                        ...document,
                        customer_name: event.target.value,
                      })
                    }
                    placeholder="Nom ou société"
                  />
                </label>
                <label>
                  E-mail
                  <input
                    type="email"
                    value={document.customer_email}
                    onChange={(event) =>
                      setDocument({
                        ...document,
                        customer_email: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Téléphone
                  <input
                    value={document.customer_phone}
                    onChange={(event) =>
                      setDocument({
                        ...document,
                        customer_phone: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Valable jusqu’au
                  <input
                    type="date"
                    value={document.valid_until ?? ""}
                    onChange={(event) =>
                      setDocument({
                        ...document,
                        valid_until: event.target.value || null,
                      })
                    }
                  />
                </label>
                <label className="quote-wide">
                  Adresse
                  <textarea
                    value={document.customer_address}
                    rows={2}
                    onChange={(event) =>
                      setDocument({
                        ...document,
                        customer_address: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="quote-wide">
                  Message d’introduction
                  <textarea
                    value={document.introduction}
                    rows={2}
                    onChange={(event) =>
                      setDocument({
                        ...document,
                        introduction: event.target.value,
                      })
                    }
                    placeholder="Quelques mots pour présenter votre proposition…"
                  />
                </label>
              </div>
            </section>
            <section className="card quote-section">
              <div className="quote-section-heading">
                <div>
                  <div className="section-title">Propositions au choix</div>
                  <p>
                    Chaque proposition a son propre prix. Une seule pourra être
                    acceptée.
                  </p>
                </div>
                <button
                  type="button"
                  className="secondary"
                  disabled={document.proposals.length >= 8}
                  onClick={addProposal}
                >
                  + Proposition
                </button>
              </div>
              <div
                className="quote-proposal-tabs"
                role="tablist"
                aria-label="Propositions"
              >
                {document.proposals.map((item, index) => {
                  const total =
                    calculations.find((row) => row.id === item.id)
                      ?.total_cents ?? 0;
                  return (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={item.id === selectedId}
                      className={item.id === selectedId ? "is-active" : ""}
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <span>
                        {index + 1}. {item.title || `Proposition ${index + 1}`}
                      </span>
                      <strong>{money(total)}</strong>
                    </button>
                  );
                })}
              </div>
              {proposal && (
                <>
                  <div className="quote-proposal-actions">
                    <button
                      className="text-button"
                      type="button"
                      disabled={document.proposals.length >= 8}
                      onClick={duplicateProposal}
                    >
                      Dupliquer cette proposition
                    </button>
                    <button
                      className="text-button"
                      type="button"
                      disabled={document.proposals.length <= 1}
                      onClick={removeProposal}
                    >
                      Supprimer
                    </button>
                  </div>
                  <div className="quote-form-grid">
                    <label>
                      Titre de la proposition
                      <input
                        value={proposal.title}
                        onChange={(event) =>
                          updateProposal({
                            ...proposal,
                            title: event.target.value,
                          })
                        }
                        placeholder="Ex. Séjour essentiel"
                      />
                    </label>
                    <label className="quote-wide">
                      Description courte
                      <textarea
                        rows={2}
                        value={proposal.description}
                        onChange={(event) =>
                          updateProposal({
                            ...proposal,
                            description: event.target.value,
                          })
                        }
                        placeholder="Expliquez ce qui distingue cette proposition…"
                      />
                    </label>
                  </div>
                  <div className="quote-lines-heading">
                    <h3>Ce que comprend cette proposition</h3>
                  </div>
                  {proposal.stays.map((stay) => (
                    <StayEditor
                      key={stay.id}
                      stay={stay}
                      gites={gites}
                      onChange={(next) =>
                        updateProposal({
                          ...proposal,
                          stays: proposal.stays.map((row) =>
                            row.id === stay.id ? next : row,
                          ),
                        })
                      }
                      onRemove={() =>
                        updateProposal({
                          ...proposal,
                          stays: proposal.stays.filter(
                            (row) => row.id !== stay.id,
                          ),
                        })
                      }
                    />
                  ))}
                  {proposal.items.map((item) => (
                    <ItemEditor
                      key={item.id}
                      item={item}
                      onChange={(next) =>
                        updateProposal({
                          ...proposal,
                          items: proposal.items.map((row) =>
                            row.id === item.id ? next : row,
                          ),
                        })
                      }
                      onRemove={() =>
                        updateProposal({
                          ...proposal,
                          items: proposal.items.filter(
                            (row) => row.id !== item.id,
                          ),
                        })
                      }
                    />
                  ))}
                  <div className="quote-add-row">
                    <button
                      type="button"
                      className="secondary"
                      disabled={!gites.length}
                      onClick={addStay}
                    >
                      + Séjour en gîte
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => addItem()}
                    >
                      + Article libre
                    </button>
                    <select
                      aria-label="Ajouter depuis le catalogue"
                      value=""
                      onChange={(event) => {
                        const item = catalog.find(
                          (row) => row.id === event.target.value,
                        );
                        if (item) addItem(item);
                      }}
                    >
                      <option value="">+ Depuis le catalogue…</option>
                      {catalog
                        .filter((item) => item.active)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label} · {formatEuro(Number(item.unit_price))}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="quote-proposal-footer">
                    <DiscountEditor
                      label="Remise proposition"
                      value={proposal.discount}
                      onChange={(discount) =>
                        updateProposal({ ...proposal, discount })
                      }
                    />
                    <strong>
                      Total :{" "}
                      {money(
                        calculations.find((row) => row.id === proposal.id)
                          ?.total_cents ?? 0,
                      )}
                    </strong>
                  </div>
                </>
              )}
            </section>
            <section className="card quote-section">
              <div className="section-title">Conditions complémentaires</div>
              <textarea
                className="quote-conditions"
                rows={3}
                value={document.conditions}
                onChange={(event) =>
                  setDocument({ ...document, conditions: event.target.value })
                }
                placeholder="Délais, modalités ou informations utiles au client…"
              />
            </section>
          </fieldset>
          {!locked && <Catalog catalog={catalog} onRefresh={refreshCatalog} />}
          <div className="quote-bottom-actions">
            {!locked && (
              <button type="button" disabled={busy} onClick={() => void save()}>
                {busy
                  ? "Enregistrement…"
                  : saved
                    ? "Enregistrer les modifications"
                    : "Enregistrer le brouillon"}
              </button>
            )}
            {saved?.status === "draft" && (
              <button
                type="button"
                className="secondary"
                disabled={busy || dirty || !ready}
                title={
                  dirty
                    ? "Enregistrez les modifications avant l’envoi."
                    : !ready
                      ? "Complétez chaque proposition avant l’envoi."
                      : ""
                }
                onClick={() => void changeStatus("sent")}
              >
                Marquer comme envoyé
              </button>
            )}
            {saved?.status === "sent" && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void changeStatus("declined")}
              >
                Marquer comme refusé
              </button>
            )}
          </div>
        </div>
        <aside className="quote-side">
          <div className="card quote-summary">
            <span className="quote-kicker">Comparatif</span>
            <h2>Les propositions</h2>
            {document.proposals.map((item, index) => (
              <div className="quote-summary-row" key={item.id}>
                <button
                  className="quote-summary-select"
                  type="button"
                  aria-pressed={item.id === selectedId}
                  onClick={() => setSelectedId(item.id)}
                >
                  {index + 1}. {item.title}
                </button>
                <strong>
                  {money(
                    calculations.find((row) => row.id === item.id)
                      ?.total_cents ?? 0,
                  )}
                </strong>
                {saved?.status === "sent" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void changeStatus("accepted", item.id)}
                  >
                    Choisie par le client
                  </button>
                )}
                {saved?.status === "accepted" &&
                  saved.selected_proposal_id === item.id && (
                    <div className="quote-chosen-actions">
                      <small className="quote-chosen">
                        ✓ Proposition acceptée
                      </small>
                      {item.stays.map((stay) => (
                        <Link
                          key={stay.id}
                          className="button-link"
                          to={`/contrats/nouveau?fromQuoteId=${encodeURIComponent(saved.id)}&stayId=${encodeURIComponent(stay.id)}`}
                        >
                          Préparer le contrat · {stay.gite_name}
                        </Link>
                      ))}
                    </div>
                  )}
              </div>
            ))}
            <button
              type="button"
              className="secondary quote-preview-toggle"
              onClick={() => setShowPreview((value) => !value)}
            >
              {showPreview ? "Masquer l’aperçu" : "Voir l’aperçu"}
            </button>
          </div>
          {showPreview && (
            <div className="card quote-preview">
              <h3>Aperçu du document</h3>
              {previewError && <p className="field-hint">{previewError}</p>}
              {preview && (
                <iframe title="Aperçu du devis" srcDoc={preview} sandbox="" />
              )}
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}

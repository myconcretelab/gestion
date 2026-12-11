import ActionMenu, { type ActionMenuItem } from "./ActionMenu";

export default function ContractActionMenu({
  number,
  hasSignedDocument,
  hasEmail,
  disabled,
  emailSending,
  deleting,
  onDetails,
  onViewSignedDocument,
  onEditSignedDocument,
  onEditReturn,
  onEmail,
  invoiceAction,
  onDelete,
}: {
  number: string;
  hasSignedDocument: boolean;
  hasEmail: boolean;
  disabled?: boolean;
  emailSending?: boolean;
  deleting?: boolean;
  onDetails?: () => void;
  onViewSignedDocument: () => void;
  onEditSignedDocument?: () => void;
  onEditReturn?: () => void;
  onEmail?: () => void;
  invoiceAction?: { to: string } | { onSelect: () => void };
  onDelete?: () => void;
}) {
  const items: ActionMenuItem[] = [];
  if (onDetails) items.push({ id: "details", label: "Détails", icon: "link", onSelect: onDetails });
  if (hasSignedDocument) items.push({ id: "view-signed-document", label: "Voir le contrat signé", icon: "contract", onSelect: onViewSignedDocument });
  if (onEditSignedDocument) items.push({
    id: "signed-document",
    label: hasSignedDocument ? "Remplacer le contrat signé" : "Ajouter le contrat signé",
    icon: "contract",
    onSelect: onEditSignedDocument,
  });
  if (onEditReturn) items.push({ id: "edit-return", label: "Modifier le retour", icon: "edit", onSelect: onEditReturn });
  if (onEmail) items.push({
    id: "email",
    label: emailSending ? "Envoi en cours…" : "Envoyer par email",
    icon: "email",
    onSelect: onEmail,
    disabled: !hasEmail || emailSending,
    description: !hasEmail ? "Email du locataire non renseigné" : undefined,
  });
  if (invoiceAction) items.push({ id: "invoice", label: "Créer une facture", icon: "invoice", ...invoiceAction });
  if (onDelete) items.push({
    id: "delete",
    label: "Supprimer",
    icon: "trash",
    danger: true,
    separatorBefore: true,
    onSelect: onDelete,
    disabled: deleting,
  });

  return <ActionMenu ariaLabel={`Actions pour le contrat ${number}`} context={number} items={items} disabled={disabled} />;
}

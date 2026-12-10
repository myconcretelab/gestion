import type { MODULE_KEYS } from "../../services/installationConfig.js";
import type { USAGE_METRICS } from "./service.js";

export const metricLabels: Record<(typeof USAGE_METRICS)[number], string> = {
  active_properties: "Hébergements actifs",
  manager_members: "Membres gestionnaires",
  worker_members: "Intervenants actifs",
  reservations_created: "Réservations créées",
  documents_generated: "Documents générés",
  storage_bytes: "Stockage utilisé",
  sms_sent: "SMS envoyés",
  automations_executed: "Automatisations exécutées",
};

export const moduleLabels: Record<(typeof MODULE_KEYS)[number], string> = {
  reservations: "Réservations et demandes",
  contracts: "Contrats",
  invoices: "Factures",
  finances: "Finances et statistiques",
  personal_expenses: "Frais personnels",
  worker_planning: "Planning des intervenants",
  web_publication: "Publication web / WordPress",
  ical: "Calendriers iCal",
  pump_airbnb: "Import Airbnb",
  smart_life: "Automatisations Smart Life",
  sms: "SMS",
  telegram: "Notifications Telegram",
  daily_email: "E-mail quotidien",
};

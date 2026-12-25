export const formatImportSource = (source: string | null | undefined) => {
  const normalized = String(source ?? "")
    .trim()
    .toLowerCase();
  if (normalized === "ical-manual") return "ICAL manuel";
  if (normalized === "ical-cron") return "ICAL cron";
  if (normalized === "ical-startup") return "ICAL démarrage";
  if (normalized === "pump") return "Pump";
  if (normalized === "pump-cron") return "Pump cron";
  if (normalized === "pump-ical-follow-up") return "Pump après iCal";
  if (normalized === "pump-refresh") return "Pump refresh";
  return source || "Import";
};

const SMARTLIFE_CODE_LABELS: Record<string, string> = {
  switch: "Interrupteur principal",
  switch_1: "Interrupteur 1",
  switch_2: "Interrupteur 2",
  switch_3: "Interrupteur 3",
  switch_4: "Interrupteur 4",
  switch_5: "Interrupteur 5",
  switch_6: "Interrupteur 6",
  switch_usb1: "Port USB 1",
  switch_usb2: "Port USB 2",
  child_lock: "Verrou enfant",
  countdown_1: "Compte à rebours 1",
  countdown_2: "Compte à rebours 2",
  countdown_3: "Compte à rebours 3",
  countdown_4: "Compte à rebours 4",
  cycle_time: "Programmation cyclique",
  relay_status: "État après remise sous tension",
  light_mode: "Mode du voyant",
  indicator_mode: "Mode du voyant",
  power_memory: "Mémoire de l'état",
  temp_set: "Température de consigne",
  temp_current: "Température actuelle",
  cur_current: "Intensité actuelle",
  cur_power: "Puissance actuelle",
  cur_voltage: "Tension actuelle",
  add_ele: "Énergie cumulée",
};

export const formatSmartlifeCodeLabel = (code: string | null | undefined) => {
  const normalized = String(code ?? "").trim();
  if (!normalized) return "Commande";
  return SMARTLIFE_CODE_LABELS[normalized] ?? normalized;
};

export const formatSmartlifeRuleAction = (
  action: "device-on" | "device-off",
) => {
  if (action === "device-off") return "Désactiver";
  return "Activer";
};

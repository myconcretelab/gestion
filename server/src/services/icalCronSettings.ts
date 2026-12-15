import fs from "node:fs";
import path from "node:path";
import { env } from "../config/env.js";
import { organizationDataPath } from "./organizationFiles.js";

export type IcalCronConfig = {
  enabled: boolean;
  auto_sync_on_app_load: boolean;
  auto_run_pump_for_new_airbnb_ical: boolean;
  mark_new_reservations_for_review: boolean;
};

const settingsFile = () => organizationDataPath("ical-cron-settings.json");

const toBoolean = (value: unknown, fallback: boolean) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "off"].includes(normalized)) return false;
  }
  return fallback;
};

export const buildDefaultIcalCronConfig = (): IcalCronConfig => ({
  enabled: env.ICAL_SYNC_ENABLED,
  auto_sync_on_app_load: false,
  auto_run_pump_for_new_airbnb_ical: false,
  mark_new_reservations_for_review: false,
});

type IcalCronConfigInput = Partial<IcalCronConfig> & {
  hour?: unknown;
  minute?: unknown;
  interval_hours?: unknown;
  run_on_start?: unknown;
};

export const normalizeIcalCronConfig = (input: IcalCronConfigInput, fallback: IcalCronConfig): IcalCronConfig => ({
  enabled: toBoolean(input.enabled, fallback.enabled),
  auto_sync_on_app_load: toBoolean(input.auto_sync_on_app_load, fallback.auto_sync_on_app_load),
  auto_run_pump_for_new_airbnb_ical: toBoolean(
    input.auto_run_pump_for_new_airbnb_ical,
    fallback.auto_run_pump_for_new_airbnb_ical
  ),
  mark_new_reservations_for_review: toBoolean(
    input.mark_new_reservations_for_review,
    fallback.mark_new_reservations_for_review,
  ),
});

const ensureDataDir = () => {
  if (!fs.existsSync(env.DATA_DIR)) {
    fs.mkdirSync(env.DATA_DIR, { recursive: true });
  }
};

export const readIcalCronConfig = (fallback?: IcalCronConfig): IcalCronConfig => {
  const defaults = fallback ?? buildDefaultIcalCronConfig();
  ensureDataDir();

  if (!fs.existsSync(settingsFile())) return defaults;

  try {
    const raw = fs.readFileSync(settingsFile(), "utf-8");
    if (!raw.trim()) return defaults;
    const parsed = JSON.parse(raw) as IcalCronConfigInput;
    return normalizeIcalCronConfig(parsed, defaults);
  } catch {
    return defaults;
  }
};

export const writeIcalCronConfig = (config: IcalCronConfig) => {
  ensureDataDir();
  fs.writeFileSync(settingsFile(), JSON.stringify(config, null, 2), "utf-8");
};

export const mergeIcalCronConfig = (current: IcalCronConfig, patch: Partial<IcalCronConfig>) =>
  normalizeIcalCronConfig(patch, current);

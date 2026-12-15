export const sanitizeMobileReservationBackHref = (value: string | null | undefined, fallback = "/aujourdhui") => {
  const trimmed = String(value ?? "").trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) return fallback;
  return trimmed;
};

import { useEffect, useState } from "react";
import { apiFetch, isAbortError } from "../../utils/api";

type EmailStatus = "pending" | "sent" | "failed" | "not_applicable";
type Notice = { message: string; error: boolean };

const noticeForStatus: Record<EmailStatus | "unknown", Notice> = {
  pending: { message: "Réservation confirmée. L’e-mail au client est en cours d’envoi.", error: false },
  sent: { message: "Réservation confirmée. L’e-mail au client a été envoyé.", error: false },
  failed: { message: "Réservation confirmée, mais l’e-mail au client n’a pas pu être envoyé.", error: true },
  not_applicable: { message: "Réservation confirmée. Aucun e-mail client à envoyer.", error: false },
  unknown: { message: "Réservation confirmée. Impossible de vérifier l’envoi de l’e-mail au client.", error: true },
};

export const useContractConfirmationEmailNotice = () => {
  const [contractId, setContractId] = useState<string | null>(null);
  const [status, setStatus] = useState<EmailStatus | "unknown">("pending");

  useEffect(() => {
    if (!contractId) return;
    let active = true;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();

    const check = async () => {
      try {
        const result = await apiFetch<{ status: EmailStatus }>(
          `/contracts/${contractId}/confirmation-email-status`,
          { signal: controller.signal },
        );
        if (!active) return;
        failures = 0;
        setStatus(result.status);
        if (result.status === "pending") timer = setTimeout(check, 2500);
      } catch (error) {
        if (!active || isAbortError(error)) return;
        failures += 1;
        if (failures >= 3) setStatus("unknown");
        else timer = setTimeout(check, 2500);
      }
    };

    void check();
    return () => {
      active = false;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [contractId]);

  return {
    notice: contractId ? noticeForStatus[status] : null,
    start: (id: string) => {
      setStatus("pending");
      setContractId(id);
    },
    clear: () => setContractId(null),
  };
};

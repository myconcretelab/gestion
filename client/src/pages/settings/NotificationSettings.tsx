import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { AppUser } from "../../utils/auth";
import NotificationChannels from "./NotificationChannels";
import NotificationRules from "./NotificationRules";
import SettingsShell from "./SettingsShell";
import { isNotificationChannels } from "./settingsNavigation";
import "./notificationSettings.css";

export default function NotificationSettings({
  currentUser,
}: {
  currentUser: AppUser | null;
}) {
  const [searchParams] = useSearchParams();
  const showChannels = isNotificationChannels(searchParams);
  const isOwner = currentUser?.permissions.isOwner === true;
  const [visited, setVisited] = useState({
    rules: !showChannels,
    channels: showChannels,
  });
  useEffect(() => {
    const section = showChannels ? "channels" : "rules";
    setVisited((current) => current[section] ? current : { ...current, [section]: true });
  }, [showChannels]);

  return (
    <SettingsShell>
      <div className="owner-notifications">
        <header className="owner-notifications__header">
          <h1>{isOwner ? (showChannels ? "Appareils et canaux" : "Règles d’envoi") : "Notifications propriétaire"}</h1>
          <p>
            Choisissez comment être averti des réservations, des tâches et des
            échéances.
          </p>
        </header>
        {isOwner ? (
          <>
            <div hidden={showChannels}>
              {(visited.rules || !showChannels) && (
                <NotificationRules active={!showChannels} />
              )}
            </div>
            <div hidden={!showChannels}>
              {(visited.channels || showChannels) && (
                <NotificationChannels currentUser={currentUser} />
              )}
            </div>
          </>
        ) : (
          <p className="note">
            Ces réglages sont réservés aux comptes propriétaires.
          </p>
        )}
      </div>
    </SettingsShell>
  );
}

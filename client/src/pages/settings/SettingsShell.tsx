import type { ReactNode } from "react";

export default function SettingsShell({ children }: { children: ReactNode }) {
  return (
    <div className="settings-page settings-page--dock">
      <div className="settings-content">{children}</div>
    </div>
  );
}

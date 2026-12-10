import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import App from "./App";
import NahoSite from "./pages/NahoSite";
import "./styles.css";
import "./appearance.css";
import "./headerNavigation.css";
import "./dockNavigation.css";
import "./pages/tasks/taskUrgency.css";
import "./pages/shared/HelpPopover.css";
import "./pages/nahoSite.css";
import { APPEARANCE_KEY, applyAppearance, readAppearance } from "./utils/appearance";

applyAppearance(readAppearance());
const isNahoPresentationHost = ["naho-app.fr", "www.naho-app.fr"].includes(window.location.hostname);
function PresentationRedirect() {
  React.useEffect(() => { window.location.replace("https://naho-app.fr/"); }, []);
  return null;
}
window.addEventListener("storage", event => {
  if (event.key === APPEARANCE_KEY || event.key === null) applyAppearance(readAppearance());
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        {isNahoPresentationHost ? <Route path="/" element={<NahoSite />} /> : null}
        <Route path="/decouvrir" element={<PresentationRedirect />} />
        <Route path="/demo" element={<NahoSite demo />} />
        <Route path="/*" element={<App />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
);

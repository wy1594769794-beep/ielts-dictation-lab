import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

// The PWA can stay open for days on a phone. Reload once when a newly
// installed service worker takes control so the visible UI matches the release.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const key = "ielts-worker-reload-v11";
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    window.location.reload();
  });
  window.addEventListener("load", () => {
    void navigator.serviceWorker.getRegistration().then((registration) => registration?.update());
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

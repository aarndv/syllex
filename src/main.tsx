import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/nunito";
import App from "./App";
import { ErrorPopupHost } from "./components/ErrorPopupHost";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import "./button-interactions.css";

async function start() {
  const useBrowserMockVault =
    import.meta.env.DEV &&
    !("__TAURI_INTERNALS__" in window) &&
    new URLSearchParams(window.location.search).get("mockVault") !== "0";

  if (useBrowserMockVault) {
    const { installBrowserMockVault } = await import("./dev/browserMockVault");
    installBrowserMockVault();
  }

  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <AppErrorBoundary><App startInVault={useBrowserMockVault} /></AppErrorBoundary>
      <ErrorPopupHost />
    </React.StrictMode>,
  );
}

void start();

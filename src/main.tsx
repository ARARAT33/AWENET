import React from "react";
import ReactDOM from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import "./styles.css";

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    window.dispatchEvent(new CustomEvent("awenet:sw-update", { detail: { apply: () => void updateSW(true) } }));
  },
  onOfflineReady() {
    window.dispatchEvent(new CustomEvent("awenet:sw-offline-ready"));
  }
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
import "@fontsource-variable/inter";
import "./index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { initPwa } from "./lib/pwa";

const root = document.getElementById("root");
if (!root) throw new Error("Root element missing");

// Registered before paint so the first offline visit is covered.
initPwa();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

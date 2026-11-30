import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installOverscrollGuard } from "./lib/overscroll-guard";
import { installDebugInstrumentation } from "./lib/debug-store";
import './index.css';

if (import.meta.env.MODE !== "production") {
  installDebugInstrumentation();
}

installOverscrollGuard();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

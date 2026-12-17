import { createRoot } from "react-dom/client";
import { DashboardApp } from "./App.js";
import { installOperatorFetchAuth } from "./lib/operator-auth.js";
import "./index.css";

installOperatorFetchAuth();
createRoot(document.getElementById("root")!).render(<DashboardApp />);

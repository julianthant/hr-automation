import { createRoot } from "react-dom/client";
import { DashboardApp } from "../../../src/dashboard/App.js";
import { installOperatorFetchAuth } from "../../../src/dashboard/lib/operator-auth.js";
import "../../../src/dashboard/index.css";

installOperatorFetchAuth();
createRoot(document.getElementById("root")!).render(<DashboardApp />);

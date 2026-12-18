import { createRoot } from "react-dom/client";
import "@/index.css";
import { DemoUiKit } from "./DemoUiKit";

const root = document.getElementById("ds-kit-root");
if (root) createRoot(root).render(<DemoUiKit />);

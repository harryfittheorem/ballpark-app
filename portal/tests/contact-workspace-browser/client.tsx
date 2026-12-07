// Test-only entry: actual CRM components; Next navigation is shimmed by the runner.
import { createRoot } from "react-dom/client";
import CRMWorkspace from "../../components/crm/CRMWorkspace";
import "../../app/theme.css";
import "../../app/ui-kit.css";
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") || "dark";
createRoot(document.getElementById("root")!).render(<CRMWorkspace preview initialLocation="20000000-0000-0000-0000-000000000001" />);

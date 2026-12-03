import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Root } from "./app/Root";

// The new platform; the previous dashboard stays at ?legacy while the redo is in progress.
const legacy = new URLSearchParams(location.search).has("legacy");
if (legacy) await import("./styles.css");

createRoot(document.getElementById("root")!).render(legacy ? <App /> : <Root />);

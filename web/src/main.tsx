import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Story } from "./story/Story";
import "./styles.css";

// The scroll story is the new UI; the previous dashboard stays at ?legacy while it's being redone.
const legacy = new URLSearchParams(location.search).has("legacy");

createRoot(document.getElementById("root")!).render(legacy ? <App /> : <Story />);

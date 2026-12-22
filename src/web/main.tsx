import "@fontsource-variable/archivo/wdth.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-600.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { demoDataSource, serverSource } from "./source.ts";
import { currentTheme } from "./theme.ts";

document.documentElement.dataset["theme"] = currentTheme();
const source = __DEMO__ ? await demoDataSource() : serverSource();
const root = document.getElementById("root");
if (root) createRoot(root).render(<StrictMode><App source={source} /></StrictMode>);

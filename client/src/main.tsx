import React, { useState } from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { LinkedInFinder } from "./LinkedInFinder";
import "./styles.css";

type View = "linkedin" | "all";

function Shell() {
  const [view, setView] = useState<View>(() => (location.hash === "#v1" ? "all" : "linkedin"));
  const go = (v: View) => {
    setView(v);
    history.replaceState(null, "", v === "all" ? "#v1" : "#linkedin");
  };
  const nav = (
    <nav className="tabs">
      <button type="button" className={view === "linkedin" ? "on" : ""} onClick={() => go("linkedin")}>v2 · LinkedIn</button>
      <button type="button" className={view === "all" ? "on" : ""} onClick={() => go("all")}>v1 · All sources</button>
    </nav>
  );
  return view === "linkedin" ? <LinkedInFinder nav={nav} /> : <App nav={nav} />;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Shell />
  </React.StrictMode>,
);

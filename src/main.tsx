import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import RegionSelector from "./RegionSelector";
import "./index.css";

const isRegionOverlay =
  new URLSearchParams(window.location.search).get("overlay") === "region";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isRegionOverlay ? <RegionSelector /> : <App />}
  </React.StrictMode>
);

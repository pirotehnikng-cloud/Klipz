import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import RegionSelector from "./RegionSelector";
import RegionBorder from "./RegionBorder";
import "./index.css";

const overlay = new URLSearchParams(window.location.search).get("overlay");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {overlay === "region" ? (
      <RegionSelector />
    ) : overlay === "border" ? (
      <RegionBorder />
    ) : (
      <App />
    )}
  </React.StrictMode>
);

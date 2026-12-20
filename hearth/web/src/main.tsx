import { Component, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "./styles.css";
import { Landing } from "./pages/Landing";
import { Tv } from "./pages/Tv";
import { Gma } from "./pages/Gma";
import { Papa } from "./pages/Papa";
import { Rohan } from "./pages/Rohan";
import { Ipad } from "./pages/Ipad";
import { Console } from "./pages/Console";
import { Listen } from "./pages/Listen";
import { Pair } from "./pages/Pair";
import { FrameCardPage } from "./pages/FrameCardPage";
import { FrameExport } from "./pages/FrameExport";
import { Scammer } from "./pages/Scammer";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[hearth] page crashed:", error, info.componentStack);
  }
  render() {
    if (this.state.error) {
      return (
        <div className="center-wrap">
          <div className="card notpaired">
            <div className="notpaired-icon" aria-hidden>
              🔥
            </div>
            <h1>This screen hit a snag.</h1>
            <p>{this.state.error.message}</p>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              Reload this page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/tv" element={<Tv />} />
        <Route path="/gma" element={<Gma />} />
        <Route path="/papa" element={<Papa />} />
        <Route path="/rohan" element={<Rohan />} />
        <Route path="/ipad" element={<Ipad />} />
        <Route path="/console" element={<Console />} />
        <Route path="/listen" element={<Listen />} />
        <Route path="/pair" element={<Pair />} />
        <Route path="/frame-card" element={<FrameCardPage />} />
        <Route path="/frame-export" element={<FrameExport />} />
        <Route path="/scammer" element={<Scammer />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);

// Service worker (Web Push for watch alerts). Quietly skipped on insecure origins.
if ("serviceWorker" in navigator && window.isSecureContext) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.warn("[hearth] service worker registration failed:", err);
    });
  });
}

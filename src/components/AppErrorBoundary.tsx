import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportError } from "../utils/errorNotifications";

export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    reportError(error.message || "An unexpected error occurred.");
  }

  render() {
    if (this.state.failed) return <main className="app-crash-state"><p>Syllex could not display this screen.</p><button type="button" onClick={() => window.location.reload()}>Reload Syllex</button></main>;
    return this.props.children;
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A part of the window that breaks shows a line and Tentar de novo instead of taking the whole window
// with it: React unmounts everything on an uncaught render error, which testers saw as a black window
// they had to quit (Uso, the end of a call, 25/10).
import { Component, type ReactNode } from "react";
import { Button } from "./kit.tsx";

export class Guard extends Component<{ children: ReactNode; label?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(`Guard${this.props.label ? ` (${this.props.label})` : ""}:`, error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="col" role="alert" style={{ alignItems: "center", justifyContent: "center", gap: 10, padding: 24, height: "100%", textAlign: "center" }}>
        <span className="t-body semibold">Esta parte travou</span>
        <span className="t-small muted" style={{ maxWidth: 360 }}>{this.state.error.message}</span>
        <Button size="md" onClick={() => this.setState({ error: null })}>Tentar de novo</Button>
      </div>
    );
  }
}

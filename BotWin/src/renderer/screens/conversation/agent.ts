// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Ligar o agente" from the conversation's banner (ConversationView.swift, 9fecfae): the one path in
// onboarding/agent.ts (turn on, sign in again, wait up to a minute), and why it didn't come from botd:failure.
import { useApp } from "../../lib/store.ts";
import { agentFailure as failure, turnOnAgentAndWait } from "../onboarding/agent.ts";

/** Why the agent didn't come back, in words. */
export const agentFailure = failure;

/** Turns the agent on and waits for it; false when it didn't come back (lastError says why). */
export async function turnOnAndWait(): Promise<boolean> {
  const why = await turnOnAgentAndWait();
  if (why) useApp.setState({ lastError: why });
  return !why;
}

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A POST to botd that waits as long as botd takes to answer (approval-mcp.ts, and the approval
// bridge's own /mcp for OpenCode in the VM). No dependencies, no side effects.

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/**
 * One request to botd, waiting as long as it takes. Not fetch(): its client gives up on an answer
 * whose headers take more than 300 s, and request_login, request_takeover and approvals wait on you
 * (up to 15 minutes): they all died at exactly five minutes. Node's own http has no such limit.
 */
export function postJson(url: string, auth: string, body: unknown): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  const data = Buffer.from(JSON.stringify(body));
  const u = new URL(url);
  return new Promise((done, fail) => {
    const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(u, {
      method: "POST", agent: false, timeout: 0,
      headers: { authorization: `Bearer ${auth}`, "content-type": "application/json", "content-length": data.length },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const ok = (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300;
        try { done({ ok, body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown> }); }
        catch (e) { fail(e); }
      });
      res.on("error", fail);
    });
    req.setTimeout(0);
    req.on("error", fail);
    req.end(data);
  });
}

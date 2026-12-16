// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// How the cloud botd reaches its computer (Bots na nuvem). The computer is a container on another
// machine; the cloud botd never holds a key to it. The supervisor (supervisor.ts), on the botd's own
// machine, listens for it on 127.0.0.1:47998 inside the botd's container and does the reaching: it
// runs commands in that person's computer only, wakes it, and keeps its screens' ports (noVNC 47079+N,
// DevTools 47221+N) open on the botd's 127.0.0.1, as Lima does on the Mac.
//
// A connection carries one request: a JSON line, then (for "exec") the command's stdin, raw, until the
// client half-closes. The answer is frames: a type byte, a 4-byte big-endian length, the bytes.

import type { Socket } from "node:net";

export const EXEC_PORT = Number(process.env.BOTD_CLOUD_EXEC_PORT ?? 47998);

export type Request =
  | { op: "exec"; argv: string[]; workdir?: string }
  | { op: "state" }
  | { op: "ensure" }
  | { op: "stop" };

export const STDOUT = 1, STDERR = 2, EXIT = 3, FAIL = 4, REPLY = 5;

export function frame(type: number, payload: Uint8Array | string): Buffer {
  const body = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
  const head = Buffer.alloc(5);
  head[0] = type; head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
}
export const exitFrame = (code: number) => { const b = Buffer.alloc(4); b.writeInt32BE(code, 0); return frame(EXIT, b); };

/** Splits a byte stream into frames as they complete. */
export class FrameReader {
  private buf: Buffer = Buffer.alloc(0);
  push(chunk: Buffer, on: (type: number, payload: Buffer) => void) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (this.buf.length >= 5) {
      const len = this.buf.readUInt32BE(1);
      if (this.buf.length < 5 + len) break;
      on(this.buf[0], this.buf.subarray(5, 5 + len));
      this.buf = this.buf.subarray(5 + len);
    }
  }
}

/** Reads the request line from a fresh connection; the rest of what arrived is handed back (stdin's first bytes). */
export function readRequest(sock: Socket, maxBytes = 1 << 20): Promise<{ request: Request; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const nl = buf.indexOf(0x0a);
      if (nl < 0) { if (buf.length > maxBytes) { cleanup(); reject(new Error("request too long")); } return; }
      cleanup();
      try { resolve({ request: parseRequest(buf.subarray(0, nl).toString("utf8")), rest: buf.subarray(nl + 1) }); } catch (e) { reject(e); }
    };
    const onEnd = () => { cleanup(); reject(new Error("closed before the request")); };
    const cleanup = () => { sock.off("data", onData); sock.off("end", onEnd); sock.pause(); };
    sock.on("data", onData); sock.on("end", onEnd);
  });
}

export function parseRequest(line: string): Request {
  const r = JSON.parse(line) as Record<string, unknown>;
  if (r.op === "exec") {
    if (!Array.isArray(r.argv) || !r.argv.length || r.argv.some((a) => typeof a !== "string")) throw new Error("exec needs argv");
    return { op: "exec", argv: r.argv as string[], ...(typeof r.workdir === "string" ? { workdir: r.workdir } : {}) };
  }
  if (r.op === "state" || r.op === "ensure" || r.op === "stop") return { op: r.op };
  throw new Error(`unknown op ${String(r.op)}`);
}

/** One word in a POSIX shell command, as-is ('…' with ' escaped). */
export const shQuote = (s: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
export const shJoin = (argv: string[]) => argv.map(shQuote).join(" ");

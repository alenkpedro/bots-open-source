// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// MCP server (stdio) for Asaas, the Brazilian payments account (cobranças por Pix, boleto e cartão).
// Asaas has no MCP server of its own, so this one speaks its API (api.asaas.com/v3) with the key the
// user pasted, which stays on this computer (ASAAS_API_KEY, from connectors.ts). Asked by a tester
// (28/10). Reading is free to run when the app is set to "Só pergunta o que muda" (names start with
// get_/list_); creating or cancelling a charge goes to the approval card. No transfers, no refunds:
// money leaving the account stays with the user, in Asaas.
// No dependencies: newline-delimited JSON-RPC.

import { createInterface } from "node:readline";

const key = process.env.ASAAS_API_KEY ?? "";
// Sandbox keys start with $aact_hmlg_; production ones with $aact_prod_ (older ones with $aact_).
const base = process.env.ASAAS_API_URL ?? (key.includes("_hmlg_") ? "https://api-sandbox.asaas.com/v3" : "https://api.asaas.com/v3");
const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");

const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const BILLING = { type: "string", enum: ["PIX", "BOLETO", "CREDIT_CARD", "UNDEFINED"], description: "PIX, BOLETO, CREDIT_CARD, or UNDEFINED (the customer picks)." };
const LIMIT = num("How many (1-100, default 20).");
const OFFSET = num("Skip this many, to page.");

type Tool = { name: string; description: string; inputSchema: object; readOnly?: true; run: (a: any) => Promise<unknown> };

const TOOLS: Tool[] = [
  { name: "get_balance", description: "The account's balance in reais.", inputSchema: obj({}), readOnly: true,
    run: () => api("GET", "/finance/balance") },
  { name: "list_customers", description: "Customers, filtered by name, CPF/CNPJ or e-mail.", readOnly: true,
    inputSchema: obj({ name: str("Part of the name."), cpfCnpj: str("CPF or CNPJ, digits only."), email: str("E-mail."), limit: LIMIT, offset: OFFSET }),
    run: (a) => api("GET", "/customers", a) },
  { name: "create_customer", description: "A new customer (needed before charging someone new).",
    inputSchema: obj({ name: str("Full name or company name."), cpfCnpj: str("CPF or CNPJ, digits only."), email: str("E-mail."), mobilePhone: str("Mobile, digits with area code.") }, ["name", "cpfCnpj"]),
    run: (a) => api("POST", "/customers", a) },
  { name: "list_payments", description: "Charges (cobranças), newest first: by customer, status or due date.", readOnly: true,
    inputSchema: obj({
      customer: str("Customer id (cus_…)."), status: str("PENDING, RECEIVED, CONFIRMED, OVERDUE, REFUNDED…"), billingType: BILLING,
      dueDateFrom: str("Due on or after (YYYY-MM-DD)."), dueDateTo: str("Due on or before (YYYY-MM-DD)."),
      paymentDateFrom: str("Paid on or after (YYYY-MM-DD)."), paymentDateTo: str("Paid on or before (YYYY-MM-DD)."), limit: LIMIT, offset: OFFSET,
    }),
    run: ({ dueDateFrom, dueDateTo, paymentDateFrom, paymentDateTo, ...a }) => api("GET", "/payments", {
      ...a, "dueDate[ge]": dueDateFrom, "dueDate[le]": dueDateTo, "paymentDate[ge]": paymentDateFrom, "paymentDate[le]": paymentDateTo,
    }) },
  { name: "get_payment", description: "One charge: value, status, due date and its links (invoiceUrl, bankSlipUrl).", readOnly: true,
    inputSchema: obj({ id: str("Charge id (pay_…).") }, ["id"]), run: (a) => api("GET", `/payments/${id(a.id)}`) },
  { name: "get_pix_qrcode", description: "A charge's Pix copia-e-cola (payload) and its expiration.", readOnly: true,
    inputSchema: obj({ id: str("Charge id (pay_…).") }, ["id"]),
    // The QR image as base64 is thousands of characters the Bot can't use: the code is enough.
    run: async (a) => { const r = await api("GET", `/payments/${id(a.id)}/pixQrCode`) as Record<string, unknown>; delete r.encodedImage; return r; } },
  { name: "get_boleto_line", description: "A boleto charge's linha digitável and barcode.", readOnly: true,
    inputSchema: obj({ id: str("Charge id (pay_…).") }, ["id"]), run: (a) => api("GET", `/payments/${id(a.id)}/identificationField`) },
  { name: "create_payment", description: "A new charge for a customer: Pix, boleto or card. Answers with its link to send the customer.",
    inputSchema: obj({ customer: str("Customer id (cus_…)."), billingType: BILLING, value: num("Value in reais."), dueDate: str("Due date (YYYY-MM-DD)."), description: str("What it's for (the customer sees it).") }, ["customer", "billingType", "value", "dueDate"]),
    run: (a) => api("POST", "/payments", a) },
  { name: "cancel_payment", description: "Cancels (deletes) a charge that wasn't paid.",
    inputSchema: obj({ id: str("Charge id (pay_…).") }, ["id"]), run: (a) => api("DELETE", `/payments/${id(a.id)}`) },
  { name: "create_payment_link", description: "A payment link anyone can pay (no customer needed).",
    inputSchema: obj({ name: str("What's being sold."), value: num("Value in reais."), billingType: BILLING, description: str("Shown on the page."), dueDateLimitDays: num("Days to pay after opening it (default 10).") }, ["name", "value"]),
    run: (a) => api("POST", "/paymentLinks", { billingType: "UNDEFINED", chargeType: "DETACHED", dueDateLimitDays: 10, ...a }) },
  { name: "list_subscriptions", description: "Recurring charges (assinaturas).", readOnly: true,
    inputSchema: obj({ customer: str("Customer id (cus_…)."), status: str("ACTIVE, EXPIRED or INACTIVE."), limit: LIMIT, offset: OFFSET }),
    run: (a) => api("GET", "/subscriptions", a) },
  { name: "list_transactions", description: "The statement (extrato): what came in and went out, between two dates.", readOnly: true,
    inputSchema: obj({ startDate: str("From (YYYY-MM-DD)."), finishDate: str("To (YYYY-MM-DD)."), limit: LIMIT, offset: OFFSET }),
    run: (a) => api("GET", "/financialTransactions", a) },
];

/** An id that can only be an id: nothing else in the path. */
function id(v: unknown): string {
  const s = String(v ?? "");
  if (!/^[\w-]+$/.test(s)) throw new Error("invalid id");
  return s;
}

/** One call to the Asaas API; its error message in Asaas' own words. */
export async function api(method: string, path: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const url = new URL(base + path);
  const body = method === "POST" ? JSON.stringify(args) : undefined;
  if (method === "GET") for (const [k, v] of Object.entries(args)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  // Asaas refuses calls without a User-Agent from accounts made since 2024.
  const res = await fetch(url, { method, body, headers: { access_token: key, "content-type": "application/json", "user-agent": "Bots" }, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const why = (json.errors as { description?: string }[] | undefined)?.map((e) => e.description).filter(Boolean).join("; ");
    throw new Error(res.status === 401 ? "A chave do Asaas não vale (cole outra em Conectados)." : why || `Asaas answered ${res.status}`);
  }
  return json;
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  let m: any;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "asaas", version: "1" } } });
  if (m.method === "tools/list") {
    return send({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS.map(({ name, description, inputSchema, readOnly }) => ({ name, description, inputSchema, ...(readOnly ? { annotations: { readOnlyHint: true } } : {}) })) } });
  }
  if (m.method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === m.params?.name);
    let result: object;
    try {
      if (!tool) throw new Error(`No tool ${m.params?.name}.`);
      result = { content: [{ type: "text", text: JSON.stringify(await tool.run(m.params?.arguments ?? {})) }] };
    } catch (e) { result = { isError: true, content: [{ type: "text", text: (e as Error).message }] }; }
    return send({ jsonrpc: "2.0", id: m.id, result });
  }
  if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
});

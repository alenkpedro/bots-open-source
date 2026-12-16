#!/usr/bin/env python3
# Usage: python3 scripts/check-connectors.py BotMac/Sources/ConnectorCatalog.swift
# Cloudflare blocks Python's HTTP client: "sem servidor de login" there is the script, not the app (curl and the app get in).
# figma is a local server (Figma's desktop app in Dev Mode): refused unless Figma is open.
"""Tests every app in the connectors catalog the way the Bots app connects to it.

- login apps (MCP OAuth): discovery (protected resource -> authorization server) and the dynamic
  client registration, with the same body the app sends (iPhone and Mac redirects);
- token / open apps: the MCP address answers (401/403/405/406/200 = alive; 404, DNS, 5xx = broken);
- stdio apps: the npm package exists.
"""
import json, re, subprocess, sys, urllib.request, urllib.error, ssl
from concurrent.futures import ThreadPoolExecutor

SRC = sys.argv[1]
src = open(SRC).read()

entries = []
# http("id", "Name", "Cat", "blurb", "symbol", "url" or nil, ... until the next entry
for m in re.finditer(r'\n        (http|stdio)\("([^"]+)", "([^"]+)",(.*?)(?=\n        (?:http|stdio|CatalogConnector)\(|\n    \])', src, re.S):
    kind, cid, name, rest = m.groups()
    if kind == "http":
        url = re.search(r'"(https?://[^"]+)"', rest)
        entries.append({"id": cid, "name": name, "kind": "login" if "login: true" in rest else ("token" if "token:" in rest else "open"),
                        "url": url.group(1) if url else None, "query": "query:" in rest})
    else:
        args = re.search(r'\[([^\]]*)\]', rest)
        pkgs = [a.strip().strip('"') for a in (args.group(1).split(",") if args else []) if a.strip().strip('"') and not a.strip().strip('"').startswith("-")]
        entries.append({"id": cid, "name": name, "kind": "stdio", "pkg": pkgs[0] if pkgs else None})
for m in re.finditer(r'CatalogConnector\(id: "([^"]+)", name: "([^"]+)",(.*?)(?=\n        (?:http|stdio|CatalogConnector)\(|\n    \])', src, re.S):
    cid, name, rest = m.groups()
    url = re.search(r'"url": \.string\("([^"]+)"\)', rest)
    kind = "oauth-own" if 'kind: "oauth"' in rest else ("local" if "stdio" in rest else ("login" if '"oauth"' in rest else "token"))
    entries.append({"id": cid, "name": name, "kind": kind, "url": url.group(1) if url else None})

ctx = ssl.create_default_context()
def req(url, data=None, headers=None, method=None):
    r = urllib.request.Request(url, data=data, headers={"User-Agent": "Bots/1 CFNetwork/1568 Darwin/25.0.0", **(headers or {})}, method=method)
    try:
        with urllib.request.urlopen(r, timeout=15, context=ctx) as res:
            return res.status, res.read(4000).decode("utf8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read(2000).decode("utf8", "replace")
    except Exception as e:
        return None, str(e)[:120]

def getjson(url):
    s, b = req(url)
    if s and 200 <= s < 300:
        try: return json.loads(b)
        except Exception: return None
    return None

def login(e):
    url = e["url"]
    from urllib.parse import urlparse
    u = urlparse(url); origin = f"{u.scheme}://{u.netloc}"; path = "" if u.path in ("", "/") else u.path
    issuer = origin
    for c in [f"/.well-known/oauth-protected-resource{path}", "/.well-known/oauth-protected-resource"]:
        p = getjson(origin + c)
        if p:
            issuer = (p.get("authorization_servers") or [issuer])[0]; break
    iu = urlparse(issuer); base = f"{iu.scheme}://{iu.netloc}"; ip = "" if iu.path in ("", "/") else iu.path
    server = None
    for c in [f"{base}/.well-known/oauth-authorization-server{ip}", f"{base}{ip}/.well-known/oauth-authorization-server",
              f"{base}/.well-known/openid-configuration{ip}", f"{base}{ip}/.well-known/openid-configuration"]:
        server = getjson(c)
        if server and server.get("authorization_endpoint"): break
        server = None
    if not server: return "sem servidor de login (descoberta falhou)"
    reg = server.get("registration_endpoint")
    if not reg: return "sem registro dinâmico (registration_endpoint ausente)"
    out = []
    for label, redirect in [("mac", "http://127.0.0.1:53682/callback"), ("iphone", "bots-app://mcp-callback")]:
        body = json.dumps({"client_name": "Bots", "redirect_uris": [redirect], "grant_types": ["authorization_code", "refresh_token"],
                           "response_types": ["code"], "token_endpoint_auth_method": "none"}).encode()
        s, b = req(reg, body, {"Content-Type": "application/json"}, "POST")
        ok = s in (200, 201) and '"client_id"' in b
        out.append(f"{label}: {'ok' if ok else f'{s} {b[:160]}'}")
    return " | ".join(out)

def alive(e):
    if not e.get("url"): return "sem endereço fixo (a pessoa cola o dela)"
    s, b = req(e["url"], b'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"bots","version":"1"}}}',
               {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}, "POST")
    if s in (200, 202, 400, 401, 403, 405, 406): return f"ok ({s})"
    return f"QUEBRADO: {s} {b[:120]}"

def stdio(e):
    if not e.get("pkg"): return "sem pacote"
    r = subprocess.run(["npm", "view", e["pkg"].split("@latest")[0] if e["pkg"].count("@") > 1 or not e["pkg"].startswith("@") else e["pkg"].rsplit("@latest", 1)[0], "version"], capture_output=True, text=True, timeout=60)
    return f"ok ({r.stdout.strip()})" if r.returncode == 0 and r.stdout.strip() else f"QUEBRADO: {r.stderr.strip()[:120]}"

def check(e):
    try:
        if e["kind"] == "login": return e, login(e)
        if e["kind"] in ("token", "open"): return e, alive(e)
        if e["kind"] == "stdio": return e, stdio(e)
        return e, f"({e['kind']}: fluxo próprio, não testado aqui)"
    except Exception as ex:
        return e, f"erro no teste: {ex}"

with ThreadPoolExecutor(8) as pool:
    for e, r in pool.map(check, entries):
        print(f"{e['kind']:6} {e['id']:22} {r}")

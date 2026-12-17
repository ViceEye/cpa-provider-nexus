#!/usr/bin/env python3
"""End-to-end CPA/Kiro plugin tests using only isolated fake credentials."""

from __future__ import annotations

import html
import json
import os
import urllib.error
import urllib.parse
import urllib.request
import time
from typing import Any


CPA = os.environ.get("CPA_BASE_URL", "http://cpa-provider-nexus-test:8317").rstrip("/")
MOCK = os.environ.get("KIRO_MOCK_BASE_URL", "http://kiro-mock:18080").rstrip("/")
API_KEY = os.environ.get("CPA_API_KEY", "cpa-provider-nexus-integration-key")
MANAGEMENT_KEY = os.environ.get(
    "CPA_MANAGEMENT_KEY", "cpa-provider-nexus-integration-management-key"
)


def request(path: str, payload: dict[str, Any] | None = None, *, mock: bool = False) -> bytes:
    base = MOCK if mock else CPA
    headers = {"Content-Type": "application/json"}
    if not mock:
        headers["Authorization"] = f"Bearer {API_KEY}"
    raw = None if payload is None else json.dumps(payload, separators=(",", ":")).encode()
    req = urllib.request.Request(base + path, data=raw, headers=headers, method="POST" if raw is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return response.read()
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")
        raise AssertionError(f"{path} returned HTTP {error.code}: {detail}") from error


def request_json(path: str, payload: dict[str, Any] | None = None, *, mock: bool = False) -> dict[str, Any]:
    return json.loads(request(path, payload, mock=mock))


def management_json(path: str, payload: dict[str, Any] | None = None, *, method: str | None = None) -> dict[str, Any]:
    req = urllib.request.Request(
        CPA + path,
        headers={"Authorization": f"Bearer {MANAGEMENT_KEY}", "Content-Type": "application/json"},
        method=method or ("GET" if payload is None else "POST"),
        data=None if payload is None else json.dumps(payload).encode(),
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")
        raise AssertionError(f"{path} returned HTTP {error.code}: {detail}") from error


def public_request(path: str, expected_status: int = 200) -> bytes:
    req = urllib.request.Request(CPA + path, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            assert response.status == expected_status, response.status
            return response.read()
    except urllib.error.HTTPError as error:
        body = error.read()
        if error.code == expected_status:
            return body
        raise AssertionError(
            f"{path} returned HTTP {error.code}, expected {expected_status}: "
            f"{body.decode('utf-8', 'replace')}"
        ) from error


def control(statuses: list[int]) -> None:
    result = request_json("/control", {"statuses": statuses}, mock=True)
    assert result == {"ok": True}, result


def stats() -> dict[str, Any]:
    return request_json("/stats", mock=True)


def chat(model: str, *, stream: bool = False, tools: bool = False) -> bytes:
    payload: dict[str, Any] = {
        "model": model,
        "stream": stream,
        "messages": [{"role": "user", "content": "isolated integration test"}],
    }
    if tools:
        payload["tools"] = [
            {
                "type": "function",
                "function": {
                    "name": "fixture_tool",
                    "description": "Fixture tool",
                    "parameters": {"type": "object", "properties": {}},
                },
            }
        ]
    return request("/v1/chat/completions", payload)


def assert_two_account_failover(snapshot: dict[str, Any], attempts: int = 2) -> None:
    accounts = snapshot["accounts"]
    assert snapshot["generate_count"] == attempts, snapshot
    assert len(accounts) == attempts, snapshot
    assert accounts[0] != accounts[-1], snapshot
    assert "unknown" not in accounts, snapshot


def verify_oauth_boundary(state: str) -> None:
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(NoRedirect)

    def send(path, method="GET", key=None, payload=None):
        headers = {"Content-Type": "application/json"}
        if key is not None:
            headers["Authorization"] = "Bearer " + key
        data = None if payload is None else json.dumps(payload).encode()
        req = urllib.request.Request(CPA + path, data=data, headers=headers, method=method)
        try:
            response = opener.open(req, timeout=20)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.code, response.headers, response.read()

    for suffix in ("oauth", "oauth/", "oauth/signin/callback", "oauth/oauth/callback", "console/oauth/start", "quota"):
        for method in ("GET", "POST"):
            for values in ({"code": "fixture-browser-code"}, {"error": "access_denied"}, {"login_option": "builderid"}):
                query = urllib.parse.urlencode({"state": state, **values})
                code, headers, _ = send("/v0/resource/plugins/cpa-provider-nexus/" + suffix + "?" + query, method)
                assert code == 404 and not headers.get("Location"), (suffix, method, code)
    for suffix in ("console", "icon.svg"):
        code, _, body = send("/v0/resource/plugins/cpa-provider-nexus/" + suffix)
        assert code == 200 and body, (suffix, code)

    path = "/v0/management/plugins/cpa-provider-nexus/oauth/callback"
    payload = {"redirect_url": "http://localhost:3128?" + urllib.parse.urlencode({"state": state, "code": "fixture-browser-code"})}
    for key in (None, "invalid-fixture-management-key", API_KEY):
        code, _, _ = send(path, "POST", key, payload)
        assert code in (401, 403), code
    code, headers, body = send(path, "POST", MANAGEMENT_KEY, payload)
    assert code == 200 and json.loads(body)["status"] == "accepted", (code, body)
    assert not headers.get("Location"), headers


def main() -> None:
    plugins = management_json("/v0/management/plugins")
    kiro = next(item for item in plugins["plugins"] if item["id"] == "cpa-provider-nexus")
    assert kiro["effective_enabled"] is True, kiro
    assert kiro["supports_oauth"] is True, kiro
    assert kiro["oauth_provider"] == "nexus", kiro

    models = request_json("/v1/models")
    model_ids = {item["id"] for item in models["data"]}
    required = {
        "nexus/fixture-model",
        "nexus/failover-402",
        "nexus/failover-403",
        "nexus/failover-429",
        "nexus/failover-500",
        "nexus/gpt-5.6-sol",
        "nexus/gpt-5.6-terra",
        "nexus/gpt-5.6-luna",
    }
    assert required <= model_ids, model_ids

    # /plugins/:id/quota is reserved for CPA's standard single-credential contract.
    quota_path = "/v0/management/plugins/cpa-provider-nexus/quotaRequest"
    quota = management_json(quota_path, {})
    assert quota["provider"] == "nexus", quota
    assert len(quota["accounts"]) >= 2, quota
    assert {"Kiro Fake Account A", "Kiro Fake Account B"} <= {
        account["label"] for account in quota["accounts"]
    }, quota
    for account in quota["accounts"]:
        single = management_json(quota_path, {"auth_index": account["auth_index"]})
        assert [item["auth_index"] for item in single["accounts"]] == [account["auth_index"]]
        selected = single["accounts"][0]
        assert selected["status"] == "ok"
        assert selected["subscription"] == account["subscription"]
        assert selected["usage"] == account["usage"]
        assert account["status"] == "ok", account
        assert account["subscription"] == "KIRO FIXTURE", account
        assert account["usage"], account
        credits = account["usage"][0]
        assert credits["usage_limit"] == 100, credits
        assert credits["current_usage"] == 25.5, credits
        assert credits["remaining"] == 74.5, credits
        assert credits["usage_percent"] == 25.5, credits

    account = next(a for a in quota["accounts"] if a["label"] == "Kiro Fake Account A")
    target = {"name": account["name"], "auth_index": account["auth_index"]}
    status_path = "/v0/management/auth-files/status"
    management_json(status_path, {**target, "disabled": True}, method="PATCH")
    try:
        for selection in [{"auth_index": target["auth_index"]}, {}]:
            result = management_json(quota_path, selection)
            selected = next(a for a in result["accounts"] if a["auth_index"] == target["auth_index"])
            assert selected["status"] == "ok" and selected["usage"] == account["usage"]
            files = management_json("/v0/management/auth-files")["files"]
            assert next(f for f in files if f["auth_index"] == target["auth_index"])["disabled"]
    finally:
        management_json(status_path, {**target, "disabled": False}, method="PATCH")

    control([])
    completion = json.loads(chat("nexus/fixture-model"))
    assert completion["choices"][0]["message"]["content"] == "mock success", completion

    stream = chat("nexus/fixture-model", stream=True).decode()
    assert "data: data:" not in stream, stream
    assert stream.count("data: [DONE]") == 1, stream
    assert '"content":"mock "' in stream and '"content":"success"' in stream, stream

    tool_completion = json.loads(chat("nexus/fixture-model", tools=True))
    tool_call = tool_completion["choices"][0]["message"]["tool_calls"][0]
    assert tool_call["function"]["name"] == "fixture_tool", tool_completion
    assert json.loads(tool_call["function"]["arguments"]) == {"value": "ok"}, tool_completion

    tool_stream = chat("nexus/fixture-model", stream=True, tools=True).decode()
    assert '"finish_reason":"tool_calls"' in tool_stream, tool_stream
    assert '"arguments":"{\\"value\\":\\"ok\\"}"' in tool_stream, tool_stream

    control([500, 200])
    assert json.loads(chat("nexus/failover-500"))["choices"][0]["message"]["content"] == "mock success"
    assert_two_account_failover(stats())

    control([402, 200])
    assert json.loads(chat("nexus/failover-402"))["choices"][0]["message"]["content"] == "mock success"
    assert_two_account_failover(stats())

    control([403, 403, 200])
    assert json.loads(chat("nexus/failover-403"))["choices"][0]["message"]["content"] == "mock success"
    snapshot = stats()
    assert_two_account_failover(snapshot, attempts=3)
    assert snapshot["accounts"][0] == snapshot["accounts"][1], snapshot
    assert snapshot["refresh_count"] == 1, snapshot
    assert snapshot["refresh_accounts"] == [snapshot["accounts"][0]], snapshot

    control([429, 200])
    failover_stream = chat("nexus/failover-429", stream=True).decode()
    assert "mock " in failover_stream and "success" in failover_stream, failover_stream
    assert_two_account_failover(stats())

    oauth = "/v0/management/plugins/cpa-provider-nexus/console/oauth"
    login = management_json(oauth + "/start", {})
    assert login["status"] == "ok" and login["state"], login
    login_url = urllib.parse.urlparse(html.unescape(login["url"]))
    login_query = urllib.parse.parse_qs(login_url.query)
    assert login_url.netloc == "app.kiro.dev" and login_url.path == "/signin", login
    assert login_query["redirect_uri"] == ["http://localhost:3128"], login_query
    verify_oauth_boundary(login["state"])

    status: dict[str, Any] = {"status": "wait"}
    for _ in range(10):
        status = management_json(
            oauth + "/status?" + urllib.parse.urlencode({"state": login["state"]})
        )
        if status["status"] not in ("wait", "pending"):
            break
        time.sleep(0.2)
    assert status["status"] == "success", status

    print("PASS: Kiro provider OpenAI and authenticated OAuth boundary integration suite")


if __name__ == "__main__":
    main()

package cline

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strings"

	"github.com/ViceEye/cpa-provider-nexus/internal/pluginrpc"
)

// Usage reads ClinePass windows independently of the prepaid account balance.
func Usage(raw []byte) ([]byte, error) {
	var req managementRequest
	_ = json.Unmarshal(raw, &req)
	callbackID := req.HostCallbackID
	var conn pluginrpc.QuotaCredential
	_ = json.Unmarshal(req.Body, &conn)
	if callbackID == "" {
		callbackID = conn.HostCallbackID
	}
	cred, err := decodeCredential(conn.StorageJSON)
	if err != nil {
		return managementJSON(http.StatusOK, map[string]any{
			"accounts": []map[string]any{{"status": "error", "error": err.Error()}},
		}), nil
	}
	if credentialNeedsRefresh(cred) {
		refreshed, err := refreshCredential(cred, callbackID)
		if err != nil {
			return managementJSON(http.StatusOK, map[string]any{
				"accounts": []map[string]any{{"status": "error", "error": err.Error()}},
			}), nil
		}
		cred = refreshed
		conn.SaveRefresh(callHost, cred)
	}

	retried := false
	get := func(path string) (int, []byte) {
		for {
			resp, err := hostHTTP(hostHTTPRequest{HostCallbackID: callbackID, Method: http.MethodGet, URL: apiBase + path, Headers: clineHTTPHeaders(cred.AccessToken, "application/json")})
			if err != nil {
				return 0, nil
			}
			if retried || (resp.StatusCode != 401 && resp.StatusCode != 403) {
				return resp.StatusCode, resp.Body
			}
			retried = true
			fresh, err := refreshCredential(cred, callbackID)
			if err != nil {
				return resp.StatusCode, nil
			}
			cred = fresh
			conn.SaveRefresh(callHost, cred)
		}
	}
	account := readQuota(get)
	account["auth_index"] = conn.AuthIndex
	return managementJSON(http.StatusOK, map[string]any{"accounts": []map[string]any{account}}), nil
}

func decodeQuota(raw []byte, out any) bool {
	var env struct {
		Success *bool           `json:"success"`
		Data    json.RawMessage `json:"data"`
	}
	if json.Unmarshal(raw, &env) != nil || (env.Success != nil && !*env.Success) {
		return false
	}
	if len(env.Data) > 0 {
		raw = env.Data
	}
	return json.Unmarshal(raw, out) == nil
}

func readQuota(get func(string) (int, []byte)) map[string]any {
	account := map[string]any{"status": "ok", "plan": "Cline"}
	var result struct {
		Limits []struct {
			Type  string      `json:"type"`
			Used  json.Number `json:"percentUsed"`
			Reset string      `json:"resetsAt"`
		} `json:"limits"`
	}
	status, raw := get(mePath + "/plan/usage-limits")
	var windows []map[string]any
	if status == 200 && decodeQuota(raw, &result) {
		for _, w := range []struct{ key, label string }{{"five_hour", "5 小时"}, {"weekly", "每周"}, {"monthly", "每月"}} {
			for _, l := range result.Limits {
				if l.Type != w.key {
					continue
				}
				n, err := l.Used.Float64()
				if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
					continue
				}
				n = min(100, max(0, n))
				windows = append(windows, map[string]any{"resource_type": w.key, "display_name": w.label, "current_usage": n, "usage_percent": n, "usage_limit": 100, "remaining": 100 - n, "unit": "%", "next_reset": l.Reset})
				break
			}
		}
	}
	if len(windows) > 0 {
		account["plan"] = "ClinePass"
		account["usage"] = windows
	} else if status != 404 {
		account["warning"] = "未能读取 ClinePass 窗口"
	}
	var user struct{ ID, ClineUserID, Subject, Email string }
	if status != 429 {
		code, body := get(mePath)
		if code == 200 && decodeQuota(body, &user) {
			account["email"] = user.Email
			seen := map[string]bool{}
			for _, id := range []string{user.ClineUserID, user.Subject, user.ID} {
				id = strings.TrimSpace(id)
				if id == "" || id == "." || id == ".." || seen[id] {
					continue
				}
				seen[id] = true
				code, body = get(fmt.Sprintf(balanceFmt, url.PathEscape(id)))
				if code == 404 {
					continue
				}
				var b struct {
					Balance json.Number `json:"balance"`
				}
				if code != 200 || !decodeQuota(body, &b) {
					break
				}
				micro, err := b.Balance.Float64()
				if err != nil || math.IsNaN(micro) || math.IsInf(micro, 0) {
					break
				}
				account["unit"] = "USD"
				account["balance"] = micro / 1e6
				account["quotas"] = []map[string]any{{"name": "Credits", "remaining": micro / 1e6, "unit": "USD"}}
				return account
			}
		}
	}
	if len(windows) == 0 {
		return map[string]any{"status": "error", "error": "Cline 余额及订阅额度均不可用"}
	}
	account["warning"] = "未能读取 Cline 余额"
	return account
}

// persistCredentialBestEffort writes the refreshed credential back to the
// host auth store under the credential's own file name.
func persistCredentialBestEffort(cred credential) {
	auth, err := authDataFromCredential(cred)
	if err != nil {
		return
	}
	_, _ = callHost("host.auth.save", map[string]any{"name": auth.FileName, "json": json.RawMessage(auth.StorageJSON)})
}

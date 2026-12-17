package pluginrpc

import (
	"bytes"
	"encoding/json"
	"strings"
)

// QuotaCredential is internal to the management adapters, never an HTTP response.
type QuotaCredential struct {
	StorageJSON    []byte `json:"StorageJSON"`
	AuthIndex      string `json:"auth_index"`
	Name           string `json:"name"`
	Disabled       bool   `json:"disabled"`
	HostCallbackID string `json:"host_callback_id"`
}

// SaveRefresh patches the original file, not a newly synthesized account.
// Preserve host fields (notably disabled, priority and model policy) and
// don't replace a credential that was rotated while fetching the quota.
func (q QuotaCredential) SaveRefresh(call Caller, updated any) {
	if q.AuthIndex == "" || q.Name == "" || strings.ContainsAny(q.Name, `/\`) {
		return
	}
	raw, err := call("host.auth.get", map[string]any{"auth_index": q.AuthIndex})
	var current struct {
		Index string                     `json:"auth_index"`
		Name  string                     `json:"name"`
		JSON  map[string]json.RawMessage `json:"json"`
	}
	if err != nil || json.Unmarshal(raw, &current) != nil || current.Index != q.AuthIndex || current.Name != q.Name || current.JSON == nil {
		return
	}
	var before, next map[string]json.RawMessage
	data, err := json.Marshal(updated)
	if err != nil || json.Unmarshal(data, &next) != nil || json.Unmarshal(q.StorageJSON, &before) != nil || before == nil {
		return
	}
	for _, field := range []string{"type", "kind", "auth_id", "refresh_token", "api_key", "access_token"} {
		if !bytes.Equal(before[field], current.JSON[field]) && !bytes.Equal(next[field], current.JSON[field]) {
			return
		}
	}
	for _, field := range []string{"access_token", "refresh_token", "expires_at", "last_refresh_at", "profile_arn", "api_region"} {
		if v, ok := next[field]; ok {
			current.JSON[field] = v
		}
	}
	if q.Disabled && bytes.Equal(before["disabled"], current.JSON["disabled"]) {
		current.JSON["disabled"] = json.RawMessage("true")
	}
	_, _ = call("host.auth.save", map[string]any{"name": q.Name, "json": current.JSON})
}

package pluginrpc

import (
	"encoding/json"
	"testing"
)

func TestSaveQuotaRefreshKeepsDisabledAndMetadata(t *testing.T) {
	const original = `{"type":"nexus","disabled":true,"priority":10,"access_token":"old","refresh_token":"before"}`
	for _, tc := range []struct {
		name, current  string
		disabled, save bool
	}{
		{"disabled", original, true, true},
		{"runtime disabled", `{"type":"nexus","access_token":"old","refresh_token":"before"}`, true, true},
		{"disabled during query", original, false, true},
		{"rotated", `{"type":"nexus","access_token":"other","refresh_token":"rotated"}`, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q := QuotaCredential{Name: "original.json", AuthIndex: "test", StorageJSON: []byte(original), Disabled: tc.disabled}
			if tc.name == "runtime disabled" || tc.name == "disabled during query" {
				q.StorageJSON = []byte(`{"type":"nexus","access_token":"old","refresh_token":"before"}`)
			}
			saved := false
			q.SaveRefresh(func(method string, payload any) (json.RawMessage, error) {
				if method == "host.auth.get" {
					return json.RawMessage(`{"auth_index":"test","name":"original.json","json":` + tc.current + `}`), nil
				}
				if method != "host.auth.save" || payload.(map[string]any)["name"] != "original.json" {
					t.Fatal("wrong destination")
				}
				saved = true
				values := payload.(map[string]any)["json"].(map[string]json.RawMessage)
				if string(values["disabled"]) != "true" || string(values["access_token"]) != `"fresh"` || string(values["refresh_token"]) != `"after"` {
					t.Fatal("status or refreshed tokens lost")
				}
				if tc.current == original && string(values["priority"]) != "10" {
					t.Fatal("priority lost")
				}
				return nil, nil
			}, map[string]any{"access_token": "fresh", "refresh_token": "after", "disabled": false, "priority": 0})
			if saved != tc.save {
				t.Fatal("unexpected persistence")
			}
		})
	}
}

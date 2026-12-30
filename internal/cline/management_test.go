package cline

import "testing"

func TestPlanAndBalance(t *testing.T) {
	account := readQuota(func(path string) (int, []byte) {
		switch path {
		case "/api/v1/users/me/plan/usage-limits":
			return 200, []byte(`{"success":true,"data":{"limits":[{"type":"monthly","percentUsed":100},{"type":"weekly","percentUsed":"33.5"},{"type":"five_hour","percentUsed":0,"resetsAt":"2026-12-30T10:00:00Z"}]}}`)
		case mePath:
			return 200, []byte(`{"data":{"clineUserId":"a/b","id":"other"}}`)
		case "/api/v1/users/a%2Fb/balance":
			return 200, []byte(`{"data":{"balance":"1250000"}}`)
		}
		t.Fatalf("unexpected endpoint %s", path)
		return 0, nil
	})
	rows := account["usage"].([]map[string]any)
	if account["balance"] != 1.25 || account["unit"] != "USD" || len(rows) != 3 || rows[0]["remaining"] != 100.0 || rows[1]["remaining"] != 66.5 || rows[2]["remaining"] != 0.0 || rows[0]["next_reset"] == "" {
		t.Fatal(account)
	}
}

func TestClinePartialQuota(t *testing.T) {
	for _, tc := range []struct {
		limits          int
		balance, status string
		warning         bool
	}{
		{404, `{"balance":0}`, "ok", false},
		{503, `{"balance":0}`, "ok", true},
		{404, `{}`, "error", false},
		{200, `{"success":false,"data":{"balance":100}}`, "ok", true},
	} {
		account := readQuota(func(path string) (int, []byte) {
			switch path {
			case mePath + "/plan/usage-limits":
				return tc.limits, []byte(`{"limits":[{"type":"weekly","percentUsed":10}]}`)
			case mePath:
				return 200, []byte(`{"id":"a"}`)
			default:
				return 200, []byte(tc.balance)
			}
		})
		if account["status"] != tc.status || (account["warning"] != nil) != tc.warning || (tc.limits == 200 && account["balance"] != nil) {
			t.Fatal(account)
		}
	}
}

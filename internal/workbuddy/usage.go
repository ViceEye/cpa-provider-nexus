package workbuddy

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/ViceEye/cpa-provider-nexus/internal/pluginrpc"
)

type billingAccount map[string]any

func (a billingAccount) number(keys ...string) (float64, bool) {
	for _, key := range keys {
		if a[key] == nil {
			continue
		}
		v, err := strconv.ParseFloat(strings.TrimSpace(fmt.Sprint(a[key])), 64)
		if err == nil && !math.IsInf(v, 0) && !math.IsNaN(v) {
			return v, true
		}
	}
	return 0, false
}

func billingTime(raw any) time.Time {
	str := strings.TrimSpace(fmt.Sprint(raw))
	if v, ok := raw.(float64); ok {
		str = strconv.FormatFloat(v, 'f', -1, 64)
	}
	if epoch, err := strconv.ParseInt(str, 10, 64); err == nil && epoch > 0 {
		if epoch >= 1e12 {
			return time.UnixMilli(epoch).UTC()
		}
		return time.Unix(epoch, 0).UTC()
	}
	for _, f := range []string{time.DateTime, time.RFC3339} {
		if t, err := time.Parse(f, str); err == nil {
			return t
		}
	}
	return time.Time{}
}

type creditPack struct {
	name, cadence          string
	end                    time.Time
	limit, used, remaining float64
}

// Prefer the gateway's precise values; a reported zero is not a missing field.
func (a billingAccount) credits(prefix string) (limit, used, remaining float64, ok bool) {
	key := prefix + "Capacity"
	limit, hasLimit := a.number(key+"SizePrecise", "Precise"+key, key+"Size", key)
	used, hasUsed := a.number(key+"UsedPrecise", "Precise"+key+"Used", key+"Used")
	remaining, hasRemaining := a.number(key+"RemainPrecise", key+"Remain")
	if !hasLimit && hasUsed && hasRemaining {
		limit, hasLimit = used+remaining, true
	}
	if !hasLimit || limit < 0 || (!hasUsed && !hasRemaining) {
		return 0, 0, 0, false
	}
	if !hasUsed {
		used = math.Max(0, limit-remaining)
	}
	if !hasRemaining {
		remaining = limit - used
	}
	return limit, used, math.Max(0, remaining), true
}

func (a billingAccount) pack() (creditPack, bool) {
	end, expiry := billingTime(a["CycleEndTime"]), billingTime(a["DeductionEndTime"])
	name, _ := a["PackageName"].(string)
	if name == "" {
		name, _ = a["SubProductName"].(string)
	}
	if name == "" {
		name = "WorkBuddy"
	}
	p := creditPack{name: name, end: end, cadence: "bonus"}
	recurring := !end.IsZero() && expiry.Sub(end) > 48*time.Hour
	var ok bool
	if recurring || end.IsZero() || expiry.IsZero() {
		p.limit, p.used, p.remaining, ok = a.credits("Cycle")
	}
	if recurring || ok {
		d := end.Sub(billingTime(a["CycleStartTime"]))
		switch {
		case d > 0 && d <= 36*time.Hour:
			p.cadence = "daily"
		case d > 0 && d <= 10*24*time.Hour:
			p.cadence = "weekly"
		default:
			p.cadence = "monthly"
		}
	}
	if !ok {
		p.limit, p.used, p.remaining, ok = a.credits("")
	}
	if !expiry.IsZero() && p.cadence == "bonus" {
		p.end = expiry
	}
	return p, ok
}

// Usage queries the CodeBuddy / WorkBuddy quota endpoint.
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

	usageURL := CNUsageURL
	if strings.ToLower(strings.TrimSpace(cred.Region)) == RegionIntl {
		usageURL = IntlUsageURL
	}

	headers := buildWorkBuddyHeaders(cred, false)
	headers.Set("Accept", "application/json")
	resp, err := hostHTTP(hostHTTPRequest{
		HostCallbackID: callbackID,
		Method:         http.MethodPost,
		URL:            usageURL,
		Headers:        headers,
		Body:           []byte("{}"),
	})
	if err != nil {
		return managementJSON(http.StatusOK, map[string]any{
			"accounts": []map[string]any{{"status": "error", "error": "WorkBuddy usage request failed: " + err.Error()}},
		}), nil
	}

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		refreshed, errRefresh := refreshCredential(cred, callbackID)
		if errRefresh != nil {
			return managementJSON(http.StatusOK, map[string]any{"accounts": []map[string]any{{"status": "error", "error": errRefresh.Error()}}}), nil
		}
		cred = refreshed
		conn.SaveRefresh(callHost, cred)
		headers = buildWorkBuddyHeaders(cred, false)
		headers.Set("Accept", "application/json")
		resp, err = hostHTTP(hostHTTPRequest{HostCallbackID: callbackID, Method: http.MethodPost, URL: usageURL, Headers: headers, Body: []byte("{}")})
		if err != nil {
			return managementJSON(http.StatusOK, map[string]any{"accounts": []map[string]any{{"status": "error", "error": "WorkBuddy usage retry failed"}}}), nil
		}
	}
	if resp.StatusCode != http.StatusOK {
		return managementJSON(http.StatusOK, map[string]any{
			"accounts": []map[string]any{{"status": "error", "error": fmt.Sprintf("WorkBuddy usage API HTTP %d", resp.StatusCode)}},
		}), nil
	}

	var quotaResp struct {
		Code *int `json:"code"`
		Data struct {
			Response struct {
				Data struct {
					Accounts []billingAccount `json:"Accounts"`
				} `json:"Data"`
			} `json:"Response"`
		} `json:"data"`
	}

	if err := json.Unmarshal(resp.Body, &quotaResp); err != nil {
		return managementJSON(http.StatusOK, map[string]any{
			"accounts": []map[string]any{{"status": "error", "error": "Failed to parse usage response: " + err.Error()}},
		}), nil
	}

	if quotaResp.Code == nil || *quotaResp.Code != 0 {
		return managementJSON(http.StatusOK, map[string]any{
			"accounts": []map[string]any{{"status": "error", "error": "WorkBuddy quota request rejected"}},
		}), nil
	}

	accounts := quotaResp.Data.Response.Data.Accounts
	var billing *Billing
	if usageURL == IntlUsageURL {
		b := intlBilling(cred, callbackID)
		billing = &b
	}
	if len(accounts) == 0 {
		return managementJSON(http.StatusOK, map[string]any{
			"accounts": []map[string]any{{
				"status":  "ok",
				"name":    cred.AccountName,
				"plan":    "WorkBuddy",
				"message": "Connected. No active credit package found.",
				"billing": billing,
			}},
		}), nil
	}

	var quotas []map[string]any
	var usage []map[string]any
	var totalRemaining float64

	packs := make([]creditPack, 0, len(accounts))
	for _, acc := range accounts {
		p, ok := acc.pack()
		if !ok {
			continue
		}
		packs = append(packs, p)
	}
	if len(packs) == 0 {
		return managementJSON(http.StatusOK, map[string]any{"accounts": []map[string]any{{"status": "error", "error": "Missing WorkBuddy credit data"}}}), nil
	}
	sort.SliceStable(packs, func(i, j int) bool {
		a, b := packs[i], packs[j]
		if (a.cadence == "bonus") != (b.cadence == "bonus") {
			return b.cadence == "bonus"
		}
		return !a.end.IsZero() && (b.end.IsZero() || a.end.Before(b.end))
	})
	for _, p := range packs {
		name, capVal, usedVal, remaining := p.name, p.limit, p.used, p.remaining
		totalRemaining += remaining

		quotaItem := map[string]any{
			"name":      name,
			"remaining": remaining,
			"total":     capVal,
			"used":      usedVal,
			"unit":      "credit",
			"unlimited": false,
		}
		quotaItem["recurring"] = p.cadence != "bonus"
		quotas = append(quotas, quotaItem)
		percent := float64(0)
		if capVal > 0 {
			percent = usedVal / capVal * 100
		}
		item := map[string]any{
			"resource_type": "credits", "display_name": name,
			"current_usage": usedVal, "usage_limit": capVal,
			"remaining": remaining, "usage_percent": percent, "unit": "credit",
			"cadence": p.cadence,
		}
		if !p.end.IsZero() {
			// Billing returns a wall clock without a time zone. Preserve the provider's date.
			item["period_end"] = p.end.Format(time.DateOnly)
			if p.cadence == "bonus" {
				quotaItem["expires_at"] = p.end.Format(time.RFC3339)
			} else {
				quotaItem["reset_at"] = p.end.Format(time.RFC3339)
			}
		}
		usage = append(usage, item)
	}

	accountName := cred.AccountName
	if accountName == "" {
		if strings.ToLower(strings.TrimSpace(cred.Region)) == RegionIntl {
			accountName = "WorkBuddy (Intl)"
		} else {
			accountName = "WorkBuddy (CN)"
		}
	}

	account := map[string]any{
		"billing":      billing,
		"status":       "ok",
		"name":         accountName,
		"plan":         packs[0].name,
		"subscription": "WorkBuddy",
		"unit":         "credit",
		"quotas":       quotas,
		"usage":        usage,
	}
	if len(packs) == len(accounts) {
		account["balance"] = totalRemaining
	} else {
		account["warning"] = "部分积分包数据缺失，仅显示可核实的额度"
	}
	if billing != nil && billing.Available != nil {
		account["balance"] = *billing.Available
	}
	return managementJSON(http.StatusOK, map[string]any{"accounts": []map[string]any{account}}), nil
}

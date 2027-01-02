package workbuddy

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

type Spend struct {
	Calls   int     `json:"calls"`
	Credits float64 `json:"credits"`
}

type Statement struct {
	Date    string           `json:"date"`
	Today   Spend            `json:"today"`
	Month   Spend            `json:"month"`
	Models  map[string]Spend `json:"models"`
	Partial bool             `json:"partial"`
}

type Checkin struct {
	Active  *bool    `json:"active"`
	Checked *bool    `json:"today_checked_in"`
	Days    *int     `json:"cumulative_days"`
	Reward  *float64 `json:"today_credit"`
}

type Billing struct {
	Available *float64   `json:"available,omitempty"`
	Frozen    *float64   `json:"frozen,omitempty"`
	Checkin   *Checkin   `json:"checkin,omitempty"`
	Statement *Statement `json:"statement,omitempty"`
}

type billingQuery func(string, any, any) bool

func intlBilling(cred credential, callbackID string) Billing {
	h := http.Header{}
	h.Set("Authorization", buildWorkBuddyHeaders(cred, false).Get("Authorization"))
	h.Set("Content-Type", "application/json")
	h.Set("X-Client-Platform", "web")
	h.Set("X-Product", "WorkBuddy AI")
	query := func(path string, params any, target any) bool {
		body, err := json.Marshal(params)
		if err != nil {
			return false
		}
		resp, err := hostHTTP(hostHTTPRequest{HostCallbackID: callbackID, Method: http.MethodPost, URL: "https://www.workbuddy.ai/billing/meter/" + path, Headers: h.Clone(), Body: body})
		if err != nil || resp.StatusCode != 200 {
			return false
		}
		var result struct {
			Code *int
			Data json.RawMessage
		}
		return json.Unmarshal(resp.Body, &result) == nil && result.Code != nil && *result.Code == 0 && string(result.Data) != "null" && json.Unmarshal(result.Data, target) == nil
	}
	var out Billing
	var summary struct {
		TotalCredits any
		CreditGroups []billingAccount
	}
	if query("get-user-resource-summary", struct{}{}, &summary) {
		if n, ok := (billingAccount{"total": summary.TotalCredits}).number("total"); ok {
			out.Available = &n
		}
		frozen := 0.0
		for _, g := range summary.CreditGroups {
			n, ok := g.number("CycleFrozenCapacity")
			if !ok {
				out.Frozen = nil
				break
			}
			frozen += n
			out.Frozen = &frozen
		}
	}
	var check Checkin
	if query("checkin-activity-status", struct{}{}, &check) && check.Active != nil {
		out.Checkin = &check
	}
	out.Statement = monthlyStatement(query, time.Now().In(time.FixedZone("UTC+8", 8*3600)))
	return out
}

func monthlyStatement(query billingQuery, now time.Time) *Statement {
	s := &Statement{Date: now.Format(time.DateOnly), Models: make(map[string]Spend), Partial: true}
	seen := map[string]bool{}
	// Bound host calls; never return prompts or upstream request identifiers.
	for page := 1; page <= 10; page++ {
		var result struct {
			Total *int
			Data  []struct {
				RequestID, Model, RequestTime string
				Credit                        any
			}
		}
		if !query("get-user-request-usage", map[string]any{
			"startTime": s.Date[:7] + "-01 00:00:00", "endTime": s.Date + " 23:59:59", "pageNum": page, "pageSize": 200,
		}, &result) || result.Total == nil || *result.Total < 0 {
			if page == 1 {
				return nil
			}
			return s
		}
		for _, r := range result.Data {
			credit, ok := (billingAccount{"credit": r.Credit}).number("credit")
			if !ok || r.RequestID == "" || seen[r.RequestID] || r.Model == "" || !strings.HasPrefix(r.RequestTime, s.Date[:7]+"-") {
				return s
			}
			seen[r.RequestID] = true
			m := s.Models[r.Model]
			m.Calls++
			m.Credits += credit
			s.Models[r.Model] = m
			s.Month.Calls++
			s.Month.Credits += credit
			if strings.HasPrefix(r.RequestTime, s.Date) {
				s.Today.Calls++
				s.Today.Credits += credit
			}
		}
		if s.Month.Calls >= *result.Total || len(result.Data) == 0 {
			s.Partial = s.Month.Calls != *result.Total
			return s
		}
	}
	return s
}

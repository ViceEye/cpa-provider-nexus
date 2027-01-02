package provider

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/ViceEye/cpa-provider-nexus/internal/cline"
	"github.com/ViceEye/cpa-provider-nexus/internal/jsonx"
	"github.com/ViceEye/cpa-provider-nexus/internal/pluginrpc"
	"github.com/ViceEye/cpa-provider-nexus/internal/workbuddy"
)

type quotaAccount struct {
	Billing          *workbuddy.Billing            `json:"billing,omitempty"`
	AuthIndex        string                        `json:"auth_index"`
	Name             string                        `json:"name"`
	Label            string                        `json:"label,omitempty"`
	Status           string                        `json:"status"`
	Error            string                        `json:"error,omitempty"`
	Warning          string                        `json:"warning,omitempty"`
	Plan             string                        `json:"plan,omitempty"`
	Balance          *float64                      `json:"balance,omitempty"`
	Unit             string                        `json:"unit,omitempty"`
	Email            string                        `json:"email,omitempty"`
	Quotas           []quotaCredit                 `json:"quotas,omitempty"`
	ModelQuotas      map[string]clineModelSnapshot `json:"model_quotas,omitempty"`
	Subscription     string                        `json:"subscription,omitempty"`
	SubscriptionType string                        `json:"subscription_type,omitempty"`
	OverageStatus    string                        `json:"overage_status,omitempty"`
	DaysUntilReset   int64                         `json:"days_until_reset,omitempty"`
	NextReset        string                        `json:"next_reset,omitempty"`
	Usage            []quotaUsageBreakdown         `json:"usage,omitempty"`
}

type quotaCredit struct {
	Total     *float64 `json:"total,omitempty"`
	Used      *float64 `json:"used,omitempty"`
	Recurring *bool    `json:"recurring,omitempty"`
	ResetAt   string   `json:"reset_at,omitempty"`
	ExpiresAt string   `json:"expires_at,omitempty"`
	Name      string   `json:"name"`
	Remaining float64  `json:"remaining"`
	Unlimited bool     `json:"unlimited,omitempty"`
	Unit      string   `json:"unit,omitempty"`
}

type quotaUsageBreakdown struct {
	Cadence         string  `json:"cadence,omitempty"`
	PeriodEnd       string  `json:"period_end,omitempty"`
	ResourceType    string  `json:"resource_type"`
	DisplayName     string  `json:"display_name"`
	Unit            string  `json:"unit,omitempty"`
	Currency        string  `json:"currency,omitempty"`
	CurrentUsage    float64 `json:"current_usage"`
	UsageLimit      float64 `json:"usage_limit"`
	Remaining       float64 `json:"remaining"`
	UsagePercent    float64 `json:"usage_percent"`
	CurrentOverages float64 `json:"current_overages,omitempty"`
	OverageCap      float64 `json:"overage_cap,omitempty"`
	OverageRate     float64 `json:"overage_rate,omitempty"`
	OverageCharges  float64 `json:"overage_charges,omitempty"`
	NextReset       string  `json:"next_reset,omitempty"`
}

func registerManagement() ([]byte, error) {
	return okEnvelope(map[string]any{
		"Routes": []any{
			map[string]any{
				"Method":      http.MethodPost,
				"Path":        "plugins/cpa-provider-nexus/oauth/relogin/start",
				"Description": "Starts Kiro OAuth again and replaces an existing Kiro credential.",
			},
			map[string]any{
				"Method":      http.MethodGet,
				"Path":        "plugins/cpa-provider-nexus/oauth/relogin/status",
				"Description": "Polls a Kiro credential replacement login.",
			},
			map[string]any{
				"Method":      http.MethodGet,
				"Path":        "plugins/cpa-provider-nexus/quota",
				"Description": "Returns sanitized Kiro quota, Cline balance, and observed Cline model-limit data.",
			},
			map[string]any{
				"Method":      http.MethodPost,
				"Path":        "plugins/cpa-provider-nexus/quotaRequest",
				"Description": "Refreshes Kiro quota and Cline balance without sending model requests.",
			},
			map[string]any{
				"Method":      http.MethodGet,
				"Path":        "plugins/cpa-provider-nexus/quota-triggers",
				"Description": "Returns scheduled Codex and Antigravity model activation plans.",
			},
			map[string]any{
				"Method":      http.MethodPost,
				"Path":        "plugins/cpa-provider-nexus/quota-triggers/run",
				"Description": "Runs one configured model activation plan immediately.",
			},
			map[string]any{
				"Method":      http.MethodGet,
				"Path":        "plugins/cpa-provider-nexus/credentials",
				"Description": "Returns sanitized CPA credential records and request statistics.",
			},
			map[string]any{"Method": http.MethodPost, "Path": "plugins/cpa-provider-nexus/console/oauth/start", "Description": "Starts provider OAuth from the Nexus Console."},
			map[string]any{"Method": http.MethodGet, "Path": "plugins/cpa-provider-nexus/console/oauth/status", "Description": "Polls provider OAuth from the Nexus Console."},
			map[string]any{"Method": http.MethodPost, "Path": "plugins/cpa-provider-nexus/console/oauth/status", "Description": "Submits a browser OAuth callback from the Nexus Console."},
			map[string]any{
				"Method":      http.MethodPost,
				"Path":        "plugins/cpa-provider-nexus/oauth/callback",
				"Description": "Accepts a Kiro browser callback and continues organization sign-in through AWS SSO OIDC.",
			},
		},
		"Resources": []any{
			map[string]any{"Path": "icon.svg"},
			map[string]any{
				"Path":        "console",
				"Menu":        "Nexus Console",
				"Description": "View provider credentials, request activity, quotas, and OAuth.",
			},
		},
	})
}

func handleManagement(raw []byte) ([]byte, error) {
	var req managementRequest
	if errUnmarshal := json.Unmarshal(raw, &req); errUnmarshal != nil {
		return nil, fmt.Errorf("decode Kiro management request: %w", errUnmarshal)
	}
	if isNexusLogoResourcePath(req.Path) {
		return okEnvelope(managementResponse{
			StatusCode: http.StatusOK,
			Headers:    http.Header{"Content-Type": []string{"image/svg+xml"}, "Cache-Control": []string{"no-store"}},
			Body:       nexusLogoSVG,
		})
	}
	if isConsoleResourcePath(req.Path) {
		return okEnvelope(managementResponse{
			StatusCode: http.StatusOK,
			Headers:    http.Header{"Content-Type": []string{"text/html; charset=utf-8"}, "Cache-Control": []string{"no-store"}},
			Body:       consolePanelHTML(),
		})
	}
	// Public resources must never fall through to management business logic.
	if strings.HasPrefix("/"+strings.Trim(strings.TrimSpace(req.Path), "/"), "/v0/resource/") {
		return managementJSON(http.StatusNotFound, map[string]any{"error": "not_found"}), nil
	}
	path := normalizeManagementPath(req.Path)
	if path == "/plugins/cpa-provider-nexus/oauth/relogin/start" {
		return handleReloginStart(req)
	}
	if path == "/plugins/cpa-provider-nexus/oauth/relogin/status" {
		return handleReloginStatus(req)
	}
	if path == "/plugins/cpa-provider-nexus/console/oauth/start" {
		return handleConsoleOAuthStart(req)
	}
	if path == "/plugins/cpa-provider-nexus/console/oauth/status" {
		return handleConsoleOAuthStatus(req)
	}
	if path == "/plugins/cpa-provider-nexus/oauth/callback" {
		return handleBrowserCallbackManagement(req)
	}
	if path == "/plugins/cpa-provider-nexus/quota-triggers" {
		if !strings.EqualFold(req.Method, http.MethodGet) {
			return okEnvelope(managementResponse{StatusCode: http.StatusMethodNotAllowed, Headers: jsonHeaders(), Body: mustJSON(map[string]any{"error": "method_not_allowed"})})
		}
		return handleQuotaTriggersGet()
	}
	if path == "/plugins/cpa-provider-nexus/quota-triggers/run" {
		if !strings.EqualFold(req.Method, http.MethodPost) {
			return okEnvelope(managementResponse{StatusCode: http.StatusMethodNotAllowed, Headers: jsonHeaders(), Body: mustJSON(map[string]any{"error": "method_not_allowed"})})
		}
		return handleQuotaTriggerRun(req)
	}
	if path == "/plugins/cpa-provider-nexus/credentials" {
		if !strings.EqualFold(req.Method, http.MethodGet) {
			return okEnvelope(managementResponse{StatusCode: http.StatusMethodNotAllowed, Headers: jsonHeaders(), Body: mustJSON(map[string]any{"error": "method_not_allowed"})})
		}
		return handleCredentialRecords()
	}
	refreshRequest := path == "/plugins/cpa-provider-nexus/quotaRequest"
	if refreshRequest {
		path = "/plugins/cpa-provider-nexus/quota"
	}
	if path != "/plugins/cpa-provider-nexus/quota" {
		return okEnvelope(managementResponse{
			StatusCode: http.StatusNotFound,
			Headers:    jsonHeaders(),
			Body:       mustJSON(map[string]any{"error": "not_found"}),
		})
	}
	if !strings.EqualFold(req.Method, http.MethodGet) && !(refreshRequest && strings.EqualFold(req.Method, http.MethodPost)) {
		return okEnvelope(managementResponse{
			StatusCode: http.StatusMethodNotAllowed,
			Headers:    jsonHeaders(),
			Body:       mustJSON(map[string]any{"error": "method_not_allowed"}),
		})
	}
	var selected string
	if refreshRequest && len(req.Body) > 0 {
		// Only an empty object or an absent body is a legacy full refresh.
		var selection map[string]string
		if json.Unmarshal(req.Body, &selection) != nil || selection == nil || len(selection) > 1 ||
			(len(selection) == 1 && strings.TrimSpace(selection["auth_index"]) == "") {
			return managementJSON(http.StatusBadRequest, map[string]any{"error": "invalid selection"}), nil
		}
		selected = strings.TrimSpace(selection["auth_index"])
	}
	accounts, errQuota := loadSelectedQuotas(req.HostCallbackID, selected)
	if errQuota != nil {
		return okEnvelope(managementResponse{
			StatusCode: http.StatusBadGateway,
			Headers:    jsonHeaders(),
			Body:       mustJSON(map[string]any{"error": "quota_query_failed", "message": errQuota.Error()}),
		})
	}
	return okEnvelope(managementResponse{
		StatusCode: http.StatusOK,
		Headers:    jsonHeaders(),
		Body: mustJSON(map[string]any{
			"provider":     providerID,
			"generated_at": time.Now().UTC().Format(time.RFC3339),
			"accounts":     accounts,
		}),
	})
}

func handleCredentialRecords() ([]byte, error) {
	result, errList := callHostCall("host.auth.list", map[string]any{})
	if errList != nil {
		return okEnvelope(managementResponse{StatusCode: http.StatusBadGateway, Headers: jsonHeaders(), Body: mustJSON(map[string]any{"error": "credential_list_failed", "message": errList.Error()})})
	}
	var list hostAuthListResponse
	if errUnmarshal := json.Unmarshal(result, &list); errUnmarshal != nil {
		return okEnvelope(managementResponse{StatusCode: http.StatusBadGateway, Headers: jsonHeaders(), Body: mustJSON(map[string]any{"error": "credential_list_failed"})})
	}
	// host.auth.list carries no request stats, so merge the plugin's in-memory
	// counters keyed by each credential's stable auth_id.
	records := make([]map[string]any, 0, len(list.Files))
	for _, entry := range list.Files {
		record := map[string]any{
			"id": entry.ID, "auth_index": entry.AuthIndex, "name": entry.Name,
			"type": entry.Type, "provider": entry.Provider, "label": entry.Label,
			"disabled": entry.Disabled,
		}
		isNexus := entry.Provider == providerID || entry.Type == providerID || entry.Provider == cline.TypeMarker || entry.Provider == workbuddy.TypeMarker
		var auth hostAuthGetResponse
		if isNexus || entry.Provider == "antigravity" {
			auth, _ = quotaCredential(entry.AuthIndex)
			kind := credentialTypeMarker(auth.JSON)
			if kind == providerID {
				kind = "kiro"
			}
			switch kind {
			case "kiro", "cline", "workbuddy":
				record["kind"] = kind
			case "antigravity":
				var project struct {
					ID        string `json:"project_id"`
					Installed struct {
						ID string `json:"project_id"`
					} `json:"installed"`
					Web struct {
						ID string `json:"project_id"`
					} `json:"web"`
				}
				if json.Unmarshal(auth.JSON, &project) == nil {
					for _, id := range []string{project.ID, project.Installed.ID, project.Web.ID} {
						if id != "" {
							record["project_id"] = id
							break
						}
					}
				}
			}
		}
		if !isNexus {
			records = append(records, record)
			continue
		}
		if authID := credentialAuthID(auth); authID != "" {
			if snap, ok := statFor(authID); ok {
				record["success"] = snap.Success
				record["failed"] = snap.Failure
				record["history"] = snap.History
				if len(snap.ClineModels) > 0 {
					record["model_quotas"] = snap.ClineModels
				}
				if snap.LastRequest != "" {
					record["last_request"] = snap.LastRequest
				}
			}
		}
		records = append(records, record)
	}
	return okEnvelope(managementResponse{StatusCode: http.StatusOK, Headers: jsonHeaders(), Body: mustJSON(map[string]any{
		"generated_at": time.Now().UTC().Format(time.RFC3339), "credentials": records,
	})})
}

// credentialAuthID resolves the stable provider auth_id for a listed credential so
// in-memory request stats can be matched to it.
func credentialAuthID(auth hostAuthGetResponse) string {
	if auth.AuthIndex == "" {
		return ""
	}
	if credentialTypeMarker(auth.JSON) == cline.TypeMarker {
		if stable := cline.StableCredentialID(auth.JSON); stable != "" {
			return stable
		}
	}
	if credentialTypeMarker(auth.JSON) == workbuddy.TypeMarker {
		if stable := workbuddy.StableCredentialID(auth.JSON); stable != "" {
			return stable
		}
	}
	cred, errCred := decodeCredential(auth.JSON)
	if errCred != nil {
		return ""
	}
	if stable := validCredentialID(cred.AuthID); stable != "" {
		return stable
	}
	nameID := strings.TrimSuffix(strings.TrimSpace(auth.Name), ".json")
	if stable := validCredentialID(nameID); stable != "" {
		return stable
	}
	return credentialID(cred)
}

func isConsoleResourcePath(value string) bool {
	path := strings.TrimRight(strings.TrimSpace(value), "/")
	return path == "/v0/resource/plugins/cpa-provider-nexus/console"
}

func isNexusLogoResourcePath(value string) bool {
	path := strings.TrimRight(strings.TrimSpace(value), "/")
	return path == nexusLogoPath
}

func normalizeManagementPath(value string) string {
	path := "/" + strings.Trim(strings.TrimSpace(value), "/")
	if strings.HasPrefix(path, "/v0/management/") {
		path = strings.TrimPrefix(path, "/v0/management")
	} else if path == "/v0/management" {
		path = "/"
	}
	return path
}

func loadKiroQuotas(callbackID string) ([]quotaAccount, error) {
	return loadSelectedQuotas(callbackID, "")
}

func loadSelectedQuotas(callbackID, selected string) ([]quotaAccount, error) {
	var list hostAuthListResponse
	if selected != "" {
		result, err := callHostCall("host.auth.get_runtime", map[string]any{"auth_index": selected})
		var runtime struct {
			Auth hostAuthFileEntry `json:"auth"`
		}
		if err != nil || json.Unmarshal(result, &runtime) != nil || runtime.Auth.AuthIndex != selected {
			return nil, fmt.Errorf("quota credential unavailable or mismatched")
		}
		list.Files = []hostAuthFileEntry{runtime.Auth}
	} else {
		result, errList := callHostCall("host.auth.list", map[string]any{})
		if errList != nil {
			return nil, fmt.Errorf("list Kiro auths: %w", errList)
		}
		if errUnmarshal := json.Unmarshal(result, &list); errUnmarshal != nil {
			return nil, fmt.Errorf("decode Kiro auth list: %w", errUnmarshal)
		}
	}
	accounts := make([]quotaAccount, 0)
	for _, entry := range list.Files {
		isNexus := strings.EqualFold(entry.Provider, providerID) || strings.EqualFold(entry.Type, providerID)
		isCline := strings.EqualFold(entry.Provider, cline.TypeMarker) || strings.EqualFold(entry.Type, cline.TypeMarker)
		isWorkBuddy := strings.EqualFold(entry.Provider, workbuddy.TypeMarker) || strings.EqualFold(entry.Type, workbuddy.TypeMarker)
		if !isNexus && !isCline && !isWorkBuddy {
			continue
		}
		account := quotaAccount{AuthIndex: entry.AuthIndex, Name: entry.Name, Label: entry.Label, Status: "error"}
		if entry.AuthIndex == "" {
			account.Error = "Kiro auth has no runtime auth index"
			accounts = append(accounts, account)
			continue
		}
		// Quota reads are independent of inference and wake-up eligibility.
		auth, errRead := quotaCredential(entry.AuthIndex)
		if errRead != nil {
			account.Error = errRead.Error()
			accounts = append(accounts, account)
			continue
		}
		conn := pluginrpc.QuotaCredential{StorageJSON: auth.JSON, AuthIndex: entry.AuthIndex, Name: auth.Name, Disabled: entry.Disabled, HostCallbackID: callbackID}
		typeMarker := credentialTypeMarker(auth.JSON)
		if typeMarker == cline.TypeMarker || typeMarker == workbuddy.TypeMarker {
			raw := mustJSON(map[string]any{
				"Body":           mustJSON(conn),
				"HostCallbackID": callbackID,
			})
			usage := cline.Usage
			if typeMarker == workbuddy.TypeMarker {
				usage = workbuddy.Usage
			}
			result, errUsage := usage(raw)
			if errUsage != nil {
				account.Error = errUsage.Error()
				accounts = append(accounts, account)
				continue
			}
			items, errDecode := parseClineUsageEnvelope(result)
			if errDecode != nil {
				account.Error = errDecode.Error()
			} else if len(items) == 1 {
				account = items[0]
				account.AuthIndex = entry.AuthIndex
				account.Name = entry.Name
				if typeMarker == cline.TypeMarker {
					account.ModelQuotas = clineModelQuotas(string(auth.JSON))
				}
			} else {
				account.Error = typeMarker + " quota returned no account"
			}
			accounts = append(accounts, account)
			continue
		}
		if errLoad := queryKiroQuota(&account, conn); errLoad != nil {
			account.Error = errLoad.Error()
		} else {
			account.Status = "ok"
		}
		accounts = append(accounts, account)
	}
	return accounts, nil
}

func clineModelQuotas(storageJSON string) map[string]clineModelSnapshot {
	authID := cline.StableCredentialID([]byte(storageJSON))
	if authID == "" {
		return nil
	}
	snap, ok := statFor(authID)
	if !ok || len(snap.ClineModels) == 0 {
		return nil
	}
	return snap.ClineModels
}

func loadKiroQuotaAccount(account *quotaAccount, callbackID string) error {
	auth, err := quotaCredential(account.AuthIndex)
	if err != nil {
		return err
	}
	return queryKiroQuota(account, pluginrpc.QuotaCredential{StorageJSON: auth.JSON, AuthIndex: auth.AuthIndex, Name: auth.Name, HostCallbackID: callbackID})
}

func queryKiroQuota(account *quotaAccount, auth pluginrpc.QuotaCredential) error {
	callbackID := auth.HostCallbackID
	if auth.AuthIndex != account.AuthIndex || credentialTypeMarker(auth.StorageJSON) != providerID {
		return fmt.Errorf("quota credential mismatch")
	}
	cred, errCredential := decodeCredential(auth.StorageJSON)
	if errCredential != nil {
		return errCredential
	}
	if cred.AuthID == "" {
		nameID := strings.TrimSuffix(strings.TrimSpace(auth.Name), ".json")
		if stableID := validCredentialID(nameID); stableID != "" {
			cred.AuthID = stableID
		} else {
			cred.AuthID = credentialID(cred)
		}
	}
	if credentialNeedsRefresh(cred) {
		refreshed, errRefresh := refreshCredential(cred, callbackID)
		if errRefresh != nil {
			return errRefresh
		}
		cred = refreshed
		auth.SaveRefresh(callHostCall, cred)
	}
	withProfile, discovered, errProfile := ensureProfileARN(cred, callbackID)
	if errProfile != nil {
		return errProfile
	}
	cred = withProfile
	if discovered {
		auth.SaveRefresh(callHostCall, cred)
	}
	resp, errHTTP := callKiroUsageLimits(cred, callbackID, loadedConfig().UsageURL)
	if errHTTP == nil && (resp.StatusCode == 401 || resp.StatusCode == 403) {
		refreshed, err := refreshCredential(cred, callbackID)
		if err != nil {
			return err
		}
		auth.SaveRefresh(callHostCall, refreshed)
		resp, errHTTP = callKiroUsageLimits(refreshed, callbackID, loadedConfig().UsageURL)
	}
	if errHTTP != nil {
		return fmt.Errorf("query Kiro quota: %w", errHTTP)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return upstreamStatusError("Kiro GetUsageLimits failed", resp.StatusCode, resp.Body)
	}
	var usage kiroUsageLimitsResponse
	if errUnmarshal := json.Unmarshal(resp.Body, &usage); errUnmarshal != nil {
		return fmt.Errorf("decode Kiro quota: %w", errUnmarshal)
	}
	account.Subscription = usage.SubscriptionInfo.SubscriptionTitle
	account.SubscriptionType = usage.SubscriptionInfo.Type
	account.OverageStatus = usage.OverageConfiguration.OverageStatus
	account.DaysUntilReset = usage.DaysUntilReset
	account.NextReset = unixFloatTime(usage.NextDateReset)
	for _, item := range usage.UsageBreakdownList {
		row := quotaUsageBreakdown{
			ResourceType: item.ResourceType,
			DisplayName:  jsonx.NonEmpty(item.DisplayName, item.DisplayNamePlural),
			Unit:         item.Unit, Currency: item.Currency,
			CurrentOverages: item.CurrentOverages, OverageCap: item.OverageCap,
			OverageRate: item.OverageRate, OverageCharges: item.OverageCharges,
			NextReset: jsonx.NonEmpty(unixFloatTime(item.NextDateReset), account.NextReset),
		}
		account.addKiroRow(row, item.kiroAmounts)
		if trial := item.Trial; trial != nil && (trial.Status == "" || strings.EqualFold(trial.Status, "ACTIVE")) {
			account.addKiroRow(quotaUsageBreakdown{
				ResourceType: item.ResourceType + "_TRIAL", DisplayName: row.DisplayName + " · 试用",
				Unit: item.Unit, Cadence: "trial", PeriodEnd: unixFloatTime(trial.Expiry),
			}, trial.kiroAmounts)
		}
	}
	return nil
}

func (account *quotaAccount) addKiroRow(row quotaUsageBreakdown, amounts kiroAmounts) {
	used, limit := amounts.CurrentUsage, amounts.UsageLimit
	if used == nil {
		used = amounts.PlainUsage
	}
	if limit == nil {
		limit = amounts.PlainLimit
	}
	if used == nil || limit == nil || *limit < 0 || *used < 0 {
		account.Warning = "部分 Kiro 额度字段缺失"
		return
	}
	row.CurrentUsage, row.UsageLimit = *used, *limit
	row.Remaining = max(0, *limit-*used)
	if *limit > 0 {
		row.UsagePercent = *used / *limit * 100
	}
	account.Usage = append(account.Usage, row)
}

func callKiroUsageLimits(cred credential, callbackID, configuredURL string) (hostHTTPResponse, error) {
	endpoint, errEndpoint := kiroUsageEndpoint(configuredURL, cred.APIRegion, cred.ProfileARN)
	if errEndpoint != nil {
		return hostHTTPResponse{}, errEndpoint
	}
	clientID := "KiroIDE-0.7.45-" + jsonx.NonEmpty(strings.TrimSpace(cred.Fingerprint), "unknown")
	return hostHTTPDoCall(hostHTTPRequest{
		HostCallbackID: callbackID,
		Method:         http.MethodGet,
		URL:            endpoint,
		Headers: http.Header{
			"Authorization":               []string{"Bearer " + cred.AccessToken},
			"Accept":                      []string{"application/json"},
			"User-Agent":                  []string{"aws-sdk-js/1.0.0 ua/2.1 os/linux lang/js md/nodejs api/codewhispererruntime#1.0.0 m/N,E " + clientID},
			"X-Amz-User-Agent":            []string{"aws-sdk-js/1.0.0 " + clientID},
			"X-Amzn-Codewhisperer-Optout": []string{"true"},
			"Amz-Sdk-Invocation-Id":       []string{randomID()},
			"Amz-Sdk-Request":             []string{"attempt=1; max=1"},
			"Connection":                  []string{"close"},
		},
	})
}

func kiroUsageEndpoint(configuredURL, region, profileARN string) (string, error) {
	region = jsonx.NonEmpty(strings.ToLower(strings.TrimSpace(region)), defaultRegion)
	fallback := "https://q." + region + ".amazonaws.com/getUsageLimits"
	endpoint := configuredRegionURL(configuredURL, fallback, region)
	parsed, errParse := url.Parse(strings.TrimSpace(endpoint))
	if errParse != nil || parsed.Scheme == "" || parsed.Host == "" {
		return "", fmt.Errorf("invalid Kiro usage endpoint")
	}
	if parsed.Path == "" || parsed.Path == "/" {
		parsed.Path = "/getUsageLimits"
	}
	query := parsed.Query()
	query.Set("origin", "AI_EDITOR")
	query.Set("resourceType", "AGENTIC_REQUEST")
	if profileARN = strings.TrimSpace(profileARN); profileARN != "" {
		query.Set("profileArn", profileARN)
	} else {
		query.Del("profileArn")
	}
	parsed.RawQuery = query.Encode()
	return parsed.String(), nil
}

func persistCredentialByNameBestEffort(name string, cred credential) {
	name = strings.TrimSpace(name)
	if name == "" {
		return
	}
	if !strings.HasSuffix(strings.ToLower(name), ".json") {
		name += ".json"
	}
	raw, errMarshal := json.Marshal(cred)
	if errMarshal != nil {
		return
	}
	_, _ = callHostCall("host.auth.save", map[string]any{"name": name, "json": json.RawMessage(raw)})
}

func unixFloatTime(value float64) string {
	if value >= 1e12 {
		value /= 1000
	}
	if value <= 0 {
		return ""
	}
	seconds := int64(value)
	nanos := int64((value - float64(seconds)) * float64(time.Second))
	return time.Unix(seconds, nanos).UTC().Format(time.RFC3339)
}

func quotaCredential(authIndex string) (hostAuthGetResponse, error) {
	if authIndex == "" {
		return hostAuthGetResponse{}, fmt.Errorf("missing quota credential index")
	}
	result, err := callHostCall("host.auth.get", map[string]any{"auth_index": authIndex})
	var auth hostAuthGetResponse
	if err != nil || json.Unmarshal(result, &auth) != nil || auth.AuthIndex != authIndex {
		return hostAuthGetResponse{}, fmt.Errorf("quota credential unavailable or mismatched")
	}
	return auth, nil
}

// parseClineUsageEnvelope unwraps the cline.Usage management envelope into
// quota accounts.
func parseClineUsageEnvelope(raw []byte) ([]quotaAccount, error) {
	var env struct {
		OK     bool `json:"ok"`
		Result struct {
			Body json.RawMessage `json:"Body"`
		} `json:"result"`
	}
	if err := json.Unmarshal(raw, &env); err != nil || !env.OK {
		return nil, fmt.Errorf("cline quota envelope invalid")
	}
	var body []byte
	if err := json.Unmarshal(env.Result.Body, &body); err != nil {
		var bodyString string
		if errString := json.Unmarshal(env.Result.Body, &bodyString); errString != nil {
			body = append([]byte(nil), env.Result.Body...)
		} else {
			body = []byte(bodyString)
		}
	}
	var parsed struct {
		Accounts []quotaAccount `json:"accounts"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, fmt.Errorf("decode cline quota accounts: %w", err)
	}
	return parsed.Accounts, nil
}

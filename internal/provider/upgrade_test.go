package provider

import (
	"encoding/json"
	"errors"
	"testing"
	"time"
)

func TestQuotaPlanReconfigureReplacesSnapshot(t *testing.T) {
	original := loadedConfig()
	t.Cleanup(func() {
		configValue.Store(original)
		configureQuotaTriggerSchedules(original.QuotaTriggers)
	})
	const plans = `
quota_triggers:
  - {id: a, provider: codex, auth_index: one, time: "08:00", timezone: UTC, model: first, enabled: false}
`
	applyConfig([]byte("enabled: true" + plans))
	before := loadedConfig()
	if len(quotaTriggerViews()) != 1 || len(before.QuotaTriggers) != 1 {
		t.Fatal("missing initial plan")
	}
	applyConfig([]byte("enabled: true\nquota_triggers:\n  - {id: b, provider: codex, auth_index: one, time: \"11:00\", timezone: UTC, model: second, enabled: false}"))
	if before.QuotaTriggers[0].ID != "a" || len(quotaTriggerViews()) != 1 || quotaTriggerViews()[0].ID != "b" {
		t.Fatal("hot reload mutated the prior configuration")
	}
	for _, raw := range []string{"enabled: true\n", "enabled: true\nquota_triggers: []", "enabled: false" + plans, "enabled: true\nquota_triggers: invalid"} {
		applyConfig([]byte("enabled: true" + plans))
		applyConfig([]byte(raw))
		if len(quotaTriggerViews()) != 0 {
			t.Fatal("removed or disabled plans remained scheduled")
		}
	}
}

func TestAccountPlanOrderAndReload(t *testing.T) {
	Shutdown()
	t.Cleanup(func() { configureQuotaTriggerSchedules(nil); startQuotaTriggerScheduler() })
	start := time.Date(2026, 12, 12, 0, 0, 0, 0, time.UTC)
	plans := []quotaTriggerSchedule{}
	for i, hour := range []string{"08:00", "13:00", "18:00", "23:00", "23:00", "07:00"} {
		model := "one"
		if i == 4 {
			model = "two"
		}
		plans = append(plans, quotaTriggerSchedule{Provider: "codex", AuthIndex: "a", ID: string(rune('a' + i)), Time: hour, Model: model, Timezone: "UTC", Enabled: i != 5})
	}
	dup := plans[0]
	dup.ID = "duplicate"
	configureAt(append(plans, dup), start)
	if len(quotaTriggerViews()) != 6 {
		t.Fatal("duplicate plan retained")
	}
	calls := make(chan string, 10)
	block := make(chan struct{})
	execute := func(s quotaTriggerSchedule, _ string) error {
		calls <- s.ID
		if s.ID == "d" {
			<-block
			return errors.New("failed")
		}
		return nil
	}
	wait := func() {
		quotaTriggerManager.Lock()
		tail := quotaTriggerManager.tails["a"]
		quotaTriggerManager.Unlock()
		if tail != nil {
			select {
			case <-tail:
			case <-time.After(2 * time.Second):
				t.Fatal("scheduler did not finish")
			}
		}
	}
	for i, hour := range []int{8, 13, 18, 23} {
		now := start.Add(time.Duration(hour) * time.Hour)
		dispatchDue(now, execute)
		dispatchDue(now, execute)
		configureAt(plans, now)
		if i == 3 {
			if _, _, _, err := beginQuotaTrigger("a"); err == nil {
				t.Fatal("manual overlap")
			}
			if <-calls != "d" {
				t.Fatal("order")
			}
			select {
			case <-calls:
				t.Fatal("same account ran concurrently")
			default:
			}
			close(block)
		}
		wait()
		want := []string{"a", "b", "c", "e"}[i]
		select {
		case actual := <-calls:
			if actual != want {
				t.Fatal(actual, want)
			}
		default:
			t.Fatal("missed", want)
		}
	}
	if len(calls) > 0 {
		t.Fatal("duplicate or disabled job")
	}
	if view, _ := quotaTriggerViewByID("d"); view.LastStatus != "error" {
		t.Fatal("failure not recorded")
	}
	if _, _, _, err := beginQuotaTrigger("f"); err == nil {
		t.Fatal("disabled plan executed")
	}
	configureAt(nil, start)
	configureAt(plans, start.Add(19*time.Hour))
	dispatchDue(start.Add(19*time.Hour), execute)
	wait()
	if len(calls) > 0 {
		t.Fatal("missed jobs replayed")
	}
	dispatchDue(start.Add(24*time.Hour+8*time.Hour), execute)
	wait()
	if len(calls) != 1 || <-calls != "a" {
		t.Fatal("new day did not run")
	}
}

func TestPlanClockSkipsNonexistentLocalTime(t *testing.T) {
	s := quotaTriggerSchedule{Enabled: true, Time: "02:30", Timezone: "America/New_York"}
	now := time.Date(2026, 3, 8, 7, 0, 0, 0, time.UTC)
	if _, _, ok := quotaTriggerDueAt(s, now); ok {
		t.Fatal("nonexistent local time")
	}
	if got := quotaTriggerNextRunAt(s, now).Format("2006-01-02 15:04"); got != "2026-03-09 02:30" {
		t.Fatal(got)
	}
	s.Time = "01:30"
	a := time.Date(2026, 11, 1, 5, 30, 0, 0, time.UTC)
	_, one, _ := quotaTriggerDueAt(s, a)
	_, two, _ := quotaTriggerDueAt(s, a.Add(time.Hour))
	if one != two {
		t.Fatal("fall-back duplicated local date")
	}
}

func TestSelectedQuotaNeverReadsUnrelatedCredentials(t *testing.T) {
	previous := callHostCall
	t.Cleanup(func() { callHostCall = previous })
	reads := 0
	callHostCall = func(method string, payload any) (json.RawMessage, error) {
		if payload.(map[string]any)["auth_index"] != "wanted" {
			t.Fatal("read outside selection", method)
		}
		if method == "host.auth.get_runtime" {
			return json.RawMessage(`{"auth":{"auth_index":"wanted","provider":"nexus"}}`), nil
		}
		if method != "host.auth.get" {
			t.Fatal("unexpected callback", method)
		}
		reads++
		return nil, errors.New("fixture failure")
	}
	items, err := loadSelectedQuotas("", "wanted")
	if err != nil || reads != 1 || len(items) != 1 || items[0].AuthIndex != "wanted" || items[0].Error == "" {
		t.Fatal(items, err)
	}
	callHostCall = func(method string, payload any) (json.RawMessage, error) {
		if method != "host.auth.get_runtime" {
			t.Fatal("unexpected credential read", method)
		}
		return json.RawMessage(`{"auth":{"auth_index":"other","provider":"nexus"}}`), nil
	}
	if _, err := loadSelectedQuotas("", "wanted"); err == nil {
		t.Fatal("accepted mismatched identity")
	}
	for _, body := range []string{`{"auth_index":" "}`, `{"authIndex":"wrong"}`, `null`, `{"auth_index":null}`} {
		resp, err := handleManagement(mustJSON(managementRequest{Method: "POST", Path: "/plugins/cpa-provider-nexus/quotaRequest", Body: []byte(body)}))
		var envelope struct{ Result managementResponse }
		if err != nil || json.Unmarshal(resp, &envelope) != nil || envelope.Result.StatusCode != 400 {
			t.Fatal("malformed selector did not fail closed", body)
		}
	}
}

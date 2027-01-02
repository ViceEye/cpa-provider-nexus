package workbuddy

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestStatement(t *testing.T) {
	now := time.Date(2027, 1, 2, 12, 0, 0, 0, time.UTC)
	pages := []string{`{"total":2,"data":[{"requestId":"one","input":"private","requestTime":"2027-01-01 15:00:00","credit":"0.125","model":"ds"}]}`, `{"total":2,"data":[{"requestId":"two","requestTime":"2027-01-02 00:00:00","credit":0,"model":"ds"}]}`}
	query := func(_ string, p, v any) bool {
		args := p.(map[string]any)
		if args["startTime"] != "2027-01-01 00:00:00" {
			t.Fatal(args)
		}
		i := args["pageNum"].(int) - 1
		return i < len(pages) && json.Unmarshal([]byte(pages[i]), v) == nil
	}
	s := monthlyStatement(query, now)
	b, _ := json.Marshal(s)
	if s.Partial || s.Month != (Spend{2, .125}) || s.Today != (Spend{1, 0}) || s.Models["ds"] != s.Month || strings.Contains(string(b), "private") {
		t.Fatal(string(b))
	}
	pages = pages[:1]
	if !monthlyStatement(query, now).Partial {
		t.Fatal("missing page")
	}
	pages = nil
	if monthlyStatement(query, now) != nil {
		t.Fatal("missing data reported as zero")
	}
}

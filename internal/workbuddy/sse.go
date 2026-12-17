package workbuddy

import (
	"bytes"
	"encoding/json"
	"fmt"
)

// SSE records may span arbitrary host HTTP chunks. Emit one JSON completion
// per plugin frame; CPA owns client framing and the terminal DONE marker.
type completionStream struct {
	pending   []byte
	data      []byte
	sawChoice bool
	toolCall  bool
	id, model string
	created   int64
	finished  bool
	done      bool
}

const maxSSERecordBytes = 16 << 20

func (s *completionStream) Feed(raw []byte) ([][]byte, error) {
	s.pending = append(s.pending, raw...)
	var frames [][]byte
	for {
		end := bytes.IndexByte(s.pending, '\n')
		if end < 0 {
			break
		}
		if end > maxSSERecordBytes {
			return nil, fmt.Errorf("SSE line too large")
		}
		line := bytes.TrimSuffix(s.pending[:end], []byte("\r"))
		s.pending = s.pending[end+1:]
		if len(line) == 0 {
			frame, err := s.dispatch()
			if err != nil {
				return nil, err
			}
			if len(frame) > 0 {
				frames = append(frames, frame)
			}
		} else if !s.done && bytes.HasPrefix(line, []byte("event:")) && string(bytes.TrimSpace(line[6:])) == "error" {
			return nil, fmt.Errorf("WorkBuddy upstream returned an SSE error")
		} else if bytes.HasPrefix(line, []byte("data:")) {
			value := bytes.TrimPrefix(line[5:], []byte(" "))
			if len(s.data)+len(value)+1 > maxSSERecordBytes {
				return nil, fmt.Errorf("SSE event too large")
			}
			if len(s.data) > 0 {
				s.data = append(s.data, '\n')
			}
			s.data = append(s.data, value...)
		}
	}
	if len(s.pending) > maxSSERecordBytes {
		return nil, fmt.Errorf("SSE line too large")
	}
	return frames, nil
}

func (s *completionStream) dispatch() ([]byte, error) {
	data := bytes.TrimSpace(s.data)
	s.data = nil
	if len(data) == 0 || s.done {
		return nil, nil
	}
	if bytes.Equal(data, []byte("[DONE]")) {
		s.done = true
		// Some gateways send DONE without a terminal choice. Never synthesize on EOF.
		if s.sawChoice && !s.finished {
			s.finished = true
			reason := "stop"
			if s.toolCall {
				reason = "tool_calls"
			}
			return json.Marshal(map[string]any{
				"object": "chat.completion.chunk", "id": s.id, "model": s.model, "created": s.created,
				"choices": []any{map[string]any{"index": 0, "delta": map[string]any{}, "finish_reason": reason}},
			})
		}
		return nil, nil
	}
	var chunk struct {
		ID      string          `json:"id"`
		Model   string          `json:"model"`
		Created int64           `json:"created"`
		Type    string          `json:"type"`
		Error   json.RawMessage `json:"error"`
		Choices []struct {
			Index        int     `json:"index"`
			FinishReason *string `json:"finish_reason"`
			Delta        *struct {
				ToolCalls []json.RawMessage `json:"tool_calls"`
			} `json:"delta"`
		} `json:"choices"`
		Usage json.RawMessage `json:"usage"`
	}
	if err := json.Unmarshal(data, &chunk); err != nil {
		return nil, fmt.Errorf("invalid completion SSE JSON")
	}
	if chunk.Type == "error" || (len(chunk.Error) > 0 && string(chunk.Error) != "null") {
		return nil, fmt.Errorf("WorkBuddy upstream returned an SSE error")
	}
	if len(chunk.Choices) == 0 && (len(chunk.Usage) == 0 || string(chunk.Usage) == "null") {
		return nil, fmt.Errorf("SSE event is not a completion")
	}
	if len(chunk.Choices) > 1 {
		return nil, fmt.Errorf("multiple choices are unsupported")
	}
	if chunk.ID != "" {
		s.id = chunk.ID
	}
	if chunk.Model != "" {
		s.model = chunk.Model
	}
	if chunk.Created != 0 {
		s.created = chunk.Created
	}
	for _, choice := range chunk.Choices {
		if choice.Index != 0 {
			return nil, fmt.Errorf("multiple choices are unsupported")
		}
		if choice.Delta != nil {
			s.sawChoice = true
			s.toolCall = s.toolCall || len(choice.Delta.ToolCalls) > 0
		}
		if choice.FinishReason != nil && *choice.FinishReason != "" {
			s.sawChoice = true
			s.finished = true
		} else if choice.FinishReason != nil {
			// Only rewrite the empty finish reason, retaining all extension fields.
			var frame map[string]json.RawMessage
			var choices []map[string]json.RawMessage
			if json.Unmarshal(data, &frame) != nil || json.Unmarshal(frame["choices"], &choices) != nil {
				return nil, fmt.Errorf("invalid completion choices")
			}
			choices[0]["finish_reason"] = json.RawMessage("null")
			frame["choices"], _ = json.Marshal(choices)
			return json.Marshal(frame)
		}
	}
	return bytes.Clone(data), nil
}

func (s *completionStream) Finish() ([][]byte, error) {
	// Accept a complete final data line without its optional trailing newline.
	frames, err := s.Feed([]byte("\n\n"))
	if err != nil {
		return nil, err
	}
	if !s.sawChoice || (!s.done && !s.finished) {
		return nil, fmt.Errorf("empty or truncated WorkBuddy completion stream")
	}
	return frames, nil
}

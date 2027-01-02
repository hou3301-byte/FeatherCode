use crate::security::redact_sensitive;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;

/// 解析 `agy models` 输出为前端统一 CodexModel JSON 结构
pub fn parse_agy_models_output(output: &str) -> Vec<Value> {
    let mut models = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("Fetching ") {
            continue;
        }
        let mut parts = trimmed.splitn(2, '\t');
        let id = parts.next().unwrap_or("").trim();
        let display = parts.next().unwrap_or(id).trim();
        if id.is_empty() || id.contains(' ') {
            continue;
        }
        models.push(json!({
            "id": id,
            "model": id,
            "displayName": display,
            "description": "AGY ACP 动态模型",
            "hidden": false,
            "isDefault": models.is_empty(),
            "supportedReasoningEfforts": [],
            "serviceTiers": []
        }));
    }
    models
}

/// 解析 `agy usage` TSV 输出为前端统一 RateLimitsPayload 结构
pub fn parse_agy_usage_output(output: &str) -> Option<Value> {
    // 示例：
    // Gemini Models	Weekly Limit Remaining	99%	2026-12-30T11:10:01Z
    // Gemini Models	Five Hour Limit Remaining	97%	2026-12-29T09:05:50Z
    // Claude and GPT models	Weekly Limit Remaining	100%
    #[derive(Default)]
    struct Bucket {
        name: String,
        five_hour_used: Option<i64>,
        five_hour_reset: Option<i64>,
        weekly_used: Option<i64>,
        weekly_reset: Option<i64>,
    }

    let mut buckets: HashMap<String, Bucket> = HashMap::new();
    let mut order: Vec<String> = Vec::new();

    for line in output.lines() {
        let cols: Vec<&str> = line.split('\t').map(|s| s.trim()).collect();
        if cols.len() < 3 {
            continue;
        }
        let group = cols[0];
        let metric = cols[1];
        let pct_str = cols[2].trim_end_matches('%');
        let Ok(remaining) = pct_str.parse::<i64>() else {
            continue;
        };
        let used = (100 - remaining).clamp(0, 100);
        let reset_ts = cols
            .get(3)
            .and_then(|ts| DateTime::parse_from_rfc3339(ts).ok())
            .map(|dt| dt.timestamp());

        if !buckets.contains_key(group) {
            order.push(group.to_string());
            buckets.insert(
                group.to_string(),
                Bucket {
                    name: group.to_string(),
                    ..Default::default()
                },
            );
        }
        let b = buckets.get_mut(group).unwrap();
        let lower_metric = metric.to_ascii_lowercase();
        if lower_metric.contains("five hour") || lower_metric.contains("5 hour") {
            b.five_hour_used = Some(used);
            b.five_hour_reset = reset_ts;
        } else if lower_metric.contains("weekly") {
            b.weekly_used = Some(used);
            b.weekly_reset = reset_ts;
        }
    }

    if order.is_empty() {
        return None;
    }

    let make_snap = |id: &str, b: &Bucket| {
        json!({
            "limitId": id,
            "limitName": b.name,
            "primary": b.five_hour_used.map(|u| json!({
                "usedPercent": u,
                "windowDurationMins": 300,
                "resetsAt": b.five_hour_reset
            })),
            "secondary": b.weekly_used.map(|u| json!({
                "usedPercent": u,
                "windowDurationMins": 10080,
                "resetsAt": b.weekly_reset
            })),
            "planType": "antigravity"
        })
    };

    let primary_group = &order[0];
    let primary_snap = make_snap("codex", &buckets[primary_group]);

    let mut by_id = serde_json::Map::new();
    by_id.insert("codex".to_string(), primary_snap.clone());
    for g in order.iter().skip(1) {
        let b = &buckets[g];
        by_id.insert(g.clone(), make_snap(g, b));
    }

    Some(json!({
        "ordinaryUsageAllowed": true,
        "rateLimits": primary_snap,
        "rateLimitsByLimitId": by_id
    }))
}

/// 解析 `agy mcp list` 输出为统一 McpServerStatusItem 列表（URL 敏感 key 自动脱敏）
pub fn parse_agy_mcp_list(output: &str) -> Vec<Value> {
    let mut items = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("NAME ") || trimmed.starts_with("NAME\t") {
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() < 3 {
            continue;
        }
        let name = cols[0];
        let kind = cols[1];
        let status = cols[2];
        let target = if cols.len() > 3 {
            redact_sensitive(&cols[3..].join(" "))
        } else {
            String::new()
        };
        items.push(json!({
            "name": name,
            "authStatus": format!("{} ({})", status, kind),
            "tools": {
                target.clone(): { "name": target, "description": "AGY MCP endpoint" }
            }
        }));
    }
    items
}

/// 将 ACP `session/list` 结果转换为统一 ThreadSummary 列表
pub fn map_acp_sessions_to_threads(result: &Value) -> Value {
    let sessions = result
        .get("sessions")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let data: Vec<Value> = sessions
        .into_iter()
        .filter_map(|s| {
            let id = s.get("sessionId").and_then(|v| v.as_str())?;
            let cwd = s.get("cwd").and_then(|v| v.as_str()).unwrap_or("");
            if cwd.starts_with("/tmp/feathercode-title-") || cwd.starts_with("/private/tmp/feathercode-title-") { return None; }
            let title = s.get("title").and_then(|v| v.as_str()).unwrap_or("");
            let updated_at = s
                .get("updatedAt")
                .and_then(|v| v.as_str())
                .and_then(|ts| DateTime::parse_from_rfc3339(ts).ok())
                .map(|dt| dt.timestamp())
                .unwrap_or_else(|| Utc::now().timestamp());
            Some(json!({
                "id": id,
                "name": if title.is_empty() || title == "(untitled)" { Value::Null } else { json!(title) },
                "preview": title,
                "cwd": cwd,
                "model": Value::Null,
                "reasoningEffort": Value::Null,
                "createdAt": updated_at,
                "updatedAt": updated_at,
                "status": { "type": "idle" },
                "archived": false
            }))
        })
        .collect();

    json!({ "data": data })
}

/// 收集 ACP `session/load` 期间的回放块，拼装成标准 TurnRecord 列表（含步骤 plan 与文件改动 turnDiff）
fn parse_acp_timestamp_secs(update: &Value) -> Option<i64> {
    let raw = update
        .get("timestamp")
        .or_else(|| update.get("createdAt"))
        .or_else(|| update.pointer("/_meta/timestamp"))
        .or_else(|| update.pointer("/_meta/createdAt"))?;
    if let Some(n) = raw.as_i64() {
        if n <= 0 {
            return None;
        }
        return Some(if n >= 1_000_000_000_000 { n / 1000 } else { n });
    }
    if let Some(s) = raw.as_str() {
        let trimmed = s.trim();
        if let Ok(n) = trimmed.parse::<i64>() {
            if n > 0 {
                return Some(if n >= 1_000_000_000_000 { n / 1000 } else { n });
            }
        }
        if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
            return Some(dt.timestamp());
        }
    }
    None
}

pub struct AcpReplayCollector {
    pub turns: Vec<Value>,
    current_items: Vec<Value>,
    current_plan: Option<Value>,
    current_diffs: Vec<String>,
    current_started_at: Option<i64>,
    current_completed_at: Option<i64>,
    current_turn_idx: usize,
    scope_cwd: Option<String>,
    scope_session_id: Option<String>,
}

impl AcpReplayCollector {
    pub fn new() -> Self {
        Self {
            turns: Vec::new(),
            current_items: Vec::new(),
            current_plan: None,
            current_diffs: Vec::new(),
            current_started_at: None,
            current_completed_at: None,
            current_turn_idx: 0,
            scope_cwd: None,
            scope_session_id: None,
        }
    }

    pub fn with_scope(cwd: Option<String>, session_id: Option<String>) -> Self {
        Self {
            scope_cwd: cwd,
            scope_session_id: session_id,
            ..Self::new()
        }
    }

    pub fn set_started_at(&mut self, ts: i64) {
        if ts > 0 {
            self.current_started_at = Some(ts);
        }
    }

    pub fn set_completed_at(&mut self, ts: i64) {
        if ts > 0 {
            self.current_completed_at = Some(ts);
        }
    }

    pub fn push_update(&mut self, update: &Value) {
        let update_ts = parse_acp_timestamp_secs(update);
        let kind = update
            .get("sessionUpdate")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        match kind {
            "user_message_chunk" => {
                let image_url = extract_acp_image_data_url(update);
                let text = extract_acp_text(update);
                if text.is_empty() && image_url.is_none() {
                    return;
                }
                // 如果前一项不是 userMessage 且已有内容，则开启新的一轮 Turn
                let last_is_user = self
                    .current_items
                    .last()
                    .and_then(|it| it.get("type").and_then(|t| t.as_str()))
                    == Some("userMessage");
                if !last_is_user && !self.current_items.is_empty() {
                    self.flush_turn();
                }
                if let Some(ts) = update_ts {
                    self.current_started_at.get_or_insert(ts);
                }
                if !last_is_user {
                    self.current_items.push(json!({
                        "id": format!("agy-u-{}-{}", self.current_turn_idx, self.current_items.len()),
                        "type": "userMessage",
                        "content": []
                    }));
                }
                if let Some(last) = self.current_items.last_mut() {
                    if let Some(arr) = last.get_mut("content").and_then(|c| c.as_array_mut()) {
                        if !text.is_empty() {
                            if let Some(prev_obj) = arr.last_mut().filter(|o| {
                                o.get("type").and_then(|t| t.as_str()) == Some("text")
                            }) {
                                let prev = prev_obj.get("text").and_then(|t| t.as_str()).unwrap_or("");
                                prev_obj["text"] = json!(format!("{}{}", prev, text));
                            } else {
                                arr.push(json!({ "type": "text", "text": text }));
                            }
                        }
                        if let Some(url) = image_url {
                            arr.push(json!({ "type": "image", "url": url }));
                        }
                    }
                }
            }
            "agent_thought_chunk" => {
                let text = extract_acp_text(update);
                if text.is_empty() {
                    return;
                }
                let last_is_reason = self
                    .current_items
                    .last()
                    .and_then(|it| it.get("type").and_then(|t| t.as_str()))
                    == Some("reasoning");
                if last_is_reason {
                    if let Some(last) = self.current_items.last_mut() {
                        if let Some(prev) = last
                            .get("summary")
                            .and_then(|s| s.get(0))
                            .and_then(|t| t.as_str())
                            .map(|s| s.to_string())
                        {
                            last["summary"][0] = json!(format!("{}{}", prev, text));
                        }
                    }
                } else {
                    self.current_items.push(json!({
                        "id": format!("agy-r-{}-{}", self.current_turn_idx, self.current_items.len()),
                        "type": "reasoning",
                        "status": "completed",
                        "summary": [text]
                    }));
                }
            }
            "agent_message_chunk" => {
                let text = extract_acp_text(update);
                if text.is_empty() {
                    return;
                }
                if let Some(ts) = update_ts {
                    self.current_started_at.get_or_insert(ts);
                    self.current_completed_at = Some(ts);
                }
                let last_is_agent = self
                    .current_items
                    .last()
                    .and_then(|it| it.get("type").and_then(|t| t.as_str()))
                    == Some("agentMessage");
                if last_is_agent {
                    if let Some(last) = self.current_items.last_mut() {
                        let prev = last.get("text").and_then(|t| t.as_str()).unwrap_or("");
                        last["text"] = json!(format!("{}{}", prev, text));
                    }
                } else {
                    self.current_items.push(json!({
                        "id": format!("agy-a-{}-{}", self.current_turn_idx, self.current_items.len()),
                        "type": "agentMessage",
                        "phase": "final_answer",
                        "text": text
                    }));
                }
            }
            "plan" => {
                if let Some(steps) = extract_acp_plan_steps(update) {
                    self.current_plan = Some(json!({
                        "explanation": Value::Null,
                        "steps": steps
                    }));
                }
            }
            "tool_call" | "tool_call_update" => {
                // update_steps 转为本轮步骤进度卡，不污染工具命令列表
                if let Some(steps) = extract_acp_plan_steps(update) {
                    self.current_plan = Some(json!({
                        "explanation": Value::Null,
                        "steps": steps
                    }));
                    return;
                }
                // update_focus 仅用于实时状态提示，不混入命令执行列表
                if is_acp_meta_tool(update) {
                    return;
                }
                let mut item = map_acp_tool_call(update);
                if !filter_file_change_for_session(
                    &mut item,
                    self.scope_cwd.as_deref(),
                    self.scope_session_id.as_deref(),
                ) {
                    return;
                }
                // 收集文件变更 Diff 用于本轮统一审查（同路径同 diff 去重）
                if item.get("type").and_then(|v| v.as_str()) == Some("fileChange") {
                    if let Some(changes) = item.get("changes").and_then(|v| v.as_array()) {
                        for ch in changes {
                            if let Some(d) = ch.get("diff").and_then(|v| v.as_str()) {
                                if !d.trim().is_empty()
                                    && !self.current_diffs.iter().any(|prev| prev == d)
                                {
                                    self.current_diffs.push(d.to_string());
                                }
                            }
                        }
                    }
                }
                let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
                if let Some(existing) = self
                    .current_items
                    .iter_mut()
                    .find(|it| it.get("id").and_then(|v| v.as_str()) == Some(id))
                {
                    if let (Some(dst), Some(src)) = (existing.as_object_mut(), item.as_object()) {
                        for (k, v) in src {
                            if v.is_null() {
                                continue;
                            }
                            if let Some(s) = v.as_str() {
                                if s.is_empty()
                                    && matches!(
                                        k.as_str(),
                                        "command" | "toolSummary" | "aggregatedOutput"
                                    )
                                {
                                    continue;
                                }
                            }
                            dst.insert(k.clone(), v.clone());
                        }
                    }
                } else {
                    self.current_items.push(item);
                }
            }
            _ => {}
        }
    }

    fn flush_turn(&mut self) {
        if self.current_items.is_empty() && self.current_plan.is_none() {
            return;
        }
        let mut turn = json!({
            "id": format!("agy-turn-{}", self.current_turn_idx),
            "items": std::mem::take(&mut self.current_items),
            "status": "completed"
        });
        if let Some(ts) = self.current_started_at.take() {
            turn["startedAt"] = json!(ts);
        }
        if let Some(ts) = self.current_completed_at.take() {
            turn["completedAt"] = json!(ts);
        }
        if let Some(plan) = self.current_plan.take() {
            turn["plan"] = plan;
        }
        let diffs = std::mem::take(&mut self.current_diffs);
        if !diffs.is_empty() {
            turn["turnDiff"] = json!(diffs.join("\n"));
        }
        self.turns.push(turn);
        self.current_turn_idx += 1;
    }

    /// 在当前运行中轮次里直接追加一条用户插话消息（不切分 Turn），与前端实时归约保持完全一致
    pub fn push_steered_user_message(&mut self, item: Value) {
        self.current_items.push(item);
    }

    pub fn finish(mut self) -> Vec<Value> {
        self.flush_turn();
        self.turns
    }

    /// 非破坏性地生成当前活跃轮次的实时快照（供 AGY 运行中跨端只读查询，严禁触发 session/load 打断任务）
    pub fn snapshot_turn(
        &self,
        turn_id: &str,
        status: &str,
        duration_ms: Option<u64>,
        error_message: Option<&str>,
    ) -> Option<Value> {
        if self.current_items.is_empty() && self.current_plan.is_none() && error_message.is_none() {
            return None;
        }
        let mut items = self.current_items.clone();
        if status == "inProgress" {
            // 运行中最后一条思考摘要保持 inProgress，避免前端误判为已完成
            if let Some(last) = items.last_mut() {
                if last.get("type").and_then(|v| v.as_str()) == Some("reasoning") {
                    last["status"] = json!("inProgress");
                }
            }
        }
        let mut turn = json!({
            "id": turn_id,
            "items": items,
            "status": status
        });
        if let Some(ts) = self.current_started_at {
            turn["startedAt"] = json!(ts);
        }
        if let Some(ts) = self.current_completed_at {
            turn["completedAt"] = json!(ts);
        }
        if let Some(plan) = &self.current_plan {
            turn["plan"] = plan.clone();
        }
        if !self.current_diffs.is_empty() {
            turn["turnDiff"] = json!(self.current_diffs.join("\n"));
        }
        if let Some(ms) = duration_ms {
            turn["durationMs"] = json!(ms);
        }
        if let Some(msg) = error_message {
            turn["error"] = json!({ "message": msg });
        }
        Some(turn)
    }
}

/// AGY 会话日志中单轮提问与最终回答的时间记录
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TranscriptTurnTiming {
    pub user_prefix: String,
    pub started_at: Option<i64>,
    pub completed_at: Option<i64>,
}

fn normalize_user_match_prefix(raw: &str) -> String {
    let mut s = raw.trim();
    if let Some(start) = s.find("<USER_REQUEST>") {
        let rest = &s[start + "<USER_REQUEST>".len()..];
        if let Some(end) = rest.find("</USER_REQUEST>") {
            s = rest[..end].trim();
        }
    }
    s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(48).collect()
}

/// 从 AGY 会话 `transcript_full.jsonl` 解析每轮提问（USER_INPUT）与最后一次非空回复（PLANNER_RESPONSE）的时间戳
pub fn parse_agy_transcript_turns(jsonl: &str) -> Vec<TranscriptTurnTiming> {
    let mut out: Vec<TranscriptTurnTiming> = Vec::new();
    let mut current: Option<TranscriptTurnTiming> = None;

    for line in jsonl.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(obj) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let source = obj.get("source").and_then(|v| v.as_str()).unwrap_or("");
        let kind = obj.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let ts = obj
            .get("created_at")
            .and_then(|v| v.as_str())
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.timestamp());
        let content = obj.get("content").and_then(|v| v.as_str()).unwrap_or("");

        if source == "USER_EXPLICIT" && kind == "USER_INPUT" {
            if let Some(prev) = current.take() {
                out.push(prev);
            }
            current = Some(TranscriptTurnTiming {
                user_prefix: normalize_user_match_prefix(content),
                started_at: ts,
                completed_at: None,
            });
        } else if source == "MODEL" && kind == "PLANNER_RESPONSE" && !content.trim().is_empty() {
            if let Some(cur) = current.as_mut() {
                if ts.is_some() {
                    cur.completed_at = ts;
                }
            }
        }
    }
    if let Some(last) = current {
        out.push(last);
    }
    out
}

fn extract_turn_user_prefix(turn: &Value) -> String {
    let mut parts = Vec::new();
    if let Some(items) = turn.get("items").and_then(|v| v.as_array()) {
        for it in items {
            if it.get("type").and_then(|v| v.as_str()) != Some("userMessage") {
                continue;
            }
            if let Some(arr) = it.get("content").and_then(|v| v.as_array()) {
                for c in arr {
                    if c.get("type").and_then(|v| v.as_str()) == Some("text") {
                        if let Some(t) = c.get("text").and_then(|v| v.as_str()) {
                            parts.push(t);
                        }
                    }
                }
            } else if let Some(t) = it.get("text").and_then(|v| v.as_str()) {
                parts.push(t);
            }
        }
    }
    normalize_user_match_prefix(&parts.join(" "))
}

/// 将从 transcript_full.jsonl 提取的时间精确回填到回放后的 AGY turns 中（优先按提问文本顺序匹配，回退按索引对齐）
pub fn apply_agy_transcript_timings(turns: &mut [Value], timings: &[TranscriptTurnTiming]) {
    if turns.is_empty() || timings.is_empty() {
        return;
    }
    let mut cursor = 0usize;
    let same_len = turns.len() == timings.len();

    for (idx, turn) in turns.iter_mut().enumerate() {
        let need_start = turn.get("startedAt").and_then(|v| v.as_i64()).is_none();
        let need_end = turn.get("completedAt").and_then(|v| v.as_i64()).is_none();
        if !need_start && !need_end {
            continue;
        }
        let prefix = extract_turn_user_prefix(turn);
        let matched = if !prefix.is_empty() {
            (cursor..timings.len()).find(|&j| {
                let candidate = &timings[j].user_prefix;
                !candidate.is_empty()
                    && (candidate == &prefix
                        || candidate.starts_with(&prefix)
                        || prefix.starts_with(candidate))
            })
        } else {
            None
        };
        let chosen = matched.or_else(|| if same_len { Some(idx) } else { None });
        if let Some(j) = chosen {
            cursor = j + 1;
            let timing = &timings[j];
            if let Some(obj) = turn.as_object_mut() {
                if need_start {
                    if let Some(st) = timing.started_at {
                        obj.insert("startedAt".to_string(), json!(st));
                    }
                }
                if need_end {
                    if let Some(end) = timing.completed_at {
                        obj.insert("completedAt".to_string(), json!(end));
                    }
                }
                if obj.get("durationMs").is_none() {
                    if let (Some(st), Some(end)) = (
                        obj.get("startedAt").and_then(|v| v.as_i64()),
                        obj.get("completedAt").and_then(|v| v.as_i64()),
                    ) {
                        if end >= st {
                            obj.insert("durationMs".to_string(), json!((end - st) * 1000));
                        }
                    }
                }
            }
        }
    }
}

/// 判断某个文件路径是否属于当前会话项目目录或本会话专属 brain 目录，
/// 防止同一 AGY 进程并发跑多个项目时跨会话串入无关项目的文件变更。
pub fn is_path_scoped_to_session(
    file_path: &str,
    cwd: Option<&str>,
    session_id: Option<&str>,
) -> bool {
    let norm = file_path.replace('\\', "/");
    let norm = norm.trim();
    if norm.is_empty() {
        return true;
    }
    let Some(raw_cwd) = cwd.map(str::trim).filter(|s| !s.is_empty() && *s != "/") else {
        return true;
    };
    let looks_abs = norm.starts_with('/')
        || [
            "Users/", "home/", "mnt/", "opt/", "var/", "tmp/", "private/", "etc/", "srv/", "root/",
            "Volumes/",
        ]
        .iter()
        .any(|prefix| norm.starts_with(prefix));
    if !looks_abs {
        return true;
    }

    let clean_file = norm.trim_start_matches('/');
    let clean_cwd = raw_cwd
        .replace('\\', "/")
        .trim()
        .trim_start_matches('/')
        .trim_end_matches('/')
        .to_string();

    if clean_file == clean_cwd || clean_file.starts_with(&format!("{}/", clean_cwd)) {
        return true;
    }
    let file_no_mnt = clean_file.strip_prefix("mnt/mac/").unwrap_or(clean_file);
    let cwd_no_mnt = clean_cwd.strip_prefix("mnt/mac/").unwrap_or(&clean_cwd);
    if file_no_mnt == cwd_no_mnt || file_no_mnt.starts_with(&format!("{}/", cwd_no_mnt)) {
        return true;
    }

    if let Some(sid) = session_id.map(str::trim).filter(|s| !s.is_empty()) {
        if clean_file.contains(&format!("/.gemini/antigravity-cli/brain/{}/", sid))
            || clean_file.contains(&format!("/.gemini/antigravity/brain/{}/", sid))
            || clean_file.starts_with(&format!(".gemini/antigravity-cli/brain/{}/", sid))
            || clean_file.starts_with(&format!(".gemini/antigravity/brain/{}/", sid))
        {
            return true;
        }
    }

    false
}

/// 过滤 fileChange 工具项中的跨项目串入变更；非 fileChange 工具原样放行。
/// 返回 `false` 表示该 fileChange 全部属于其他不相关项目，应直接丢弃。
pub fn filter_file_change_for_session(
    item: &mut Value,
    cwd: Option<&str>,
    session_id: Option<&str>,
) -> bool {
    if item.get("type").and_then(|v| v.as_str()) != Some("fileChange") {
        return true;
    }
    let Some(arr) = item.get_mut("changes").and_then(|v| v.as_array_mut()) else {
        return true;
    };
    if arr.is_empty() {
        return true;
    }
    arr.retain(|ch| {
        let path = ch.get("path").and_then(|v| v.as_str()).unwrap_or("");
        is_path_scoped_to_session(path, cwd, session_id)
    });
    !arr.is_empty()
}

/// 判断是否为 AGY 内部状态元工具（如 update_focus / update_steps），避免当作普通 shell 命令展示
pub fn is_acp_meta_tool(update: &Value) -> bool {
    let name = update
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    matches!(name, "update_focus" | "update_steps")
}

/// 从 ACP `plan` 更新或 AGY `update_steps` 工具调用中提取标准步骤数组 `[{ step, status }]`
pub fn extract_acp_plan_steps(update: &Value) -> Option<Vec<Value>> {
    // 1. 标准 ACP sessionUpdate: "plan"
    if let Some(entries) = update.get("entries").and_then(|v| v.as_array()) {
        let steps: Vec<Value> = entries
            .iter()
            .filter_map(|e| {
                let text = e.get("content").and_then(|c| c.as_str())?.trim();
                if text.is_empty() {
                    return None;
                }
                let status = normalize_step_status(e.get("status").and_then(|s| s.as_str()));
                Some(json!({ "step": text, "status": status }))
            })
            .collect();
        if !steps.is_empty() {
            return Some(steps);
        }
    }

    // 2. AGY 工具调用 tool_call(name = "update_steps")
    let name = update.get("name").and_then(|v| v.as_str()).unwrap_or("");
    let title = update.get("title").and_then(|v| v.as_str()).unwrap_or("");
    if name == "update_steps" || title.contains("update_steps") {
        let arr = update
            .get("args")
            .and_then(|a| a.get("steps"))
            .and_then(|s| s.as_array())
            .or_else(|| {
                update
                    .get("rawInput")
                    .and_then(|a| a.get("steps"))
                    .and_then(|s| s.as_array())
            })?;
        let steps: Vec<Value> = arr
            .iter()
            .filter_map(|s| {
                let text = s
                    .get("title")
                    .or_else(|| s.get("step"))
                    .or_else(|| s.get("content"))
                    .and_then(|v| v.as_str())?
                    .trim();
                if text.is_empty() {
                    return None;
                }
                let status = normalize_step_status(s.get("status").and_then(|v| v.as_str()));
                Some(json!({ "step": text, "status": status }))
            })
            .collect();
        if !steps.is_empty() {
            return Some(steps);
        }
    }

    None
}

fn normalize_step_status(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("pending").to_ascii_lowercase().as_str() {
        "done" | "completed" => "completed",
        "in_progress" | "inprogress" | "running" => "inProgress",
        "failed" | "error" => "failed",
        "skipped" => "skipped",
        _ => "pending",
    }
}

/// 生成标准 Unified Diff 文本（供前端 DiffPanel 统计增删行与双视图审查）
pub fn build_unified_diff(path: &str, old_text: Option<&str>, new_text: &str) -> String {
    let clean_path = path.trim_start_matches('/');
    let old_str = old_text.unwrap_or("");
    let old_lines: Vec<&str> = if old_str.is_empty() {
        Vec::new()
    } else {
        old_str.lines().collect()
    };
    let new_lines: Vec<&str> = if new_text.is_empty() {
        Vec::new()
    } else {
        new_text.lines().collect()
    };

    let is_add = old_lines.is_empty() && !new_lines.is_empty();
    let mut out = String::new();
    out.push_str(&format!("diff --git a/{0} b/{0}\n", clean_path));
    if is_add {
        out.push_str("new file mode 100644\n");
        out.push_str("--- /dev/null\n");
        out.push_str(&format!("+++ b/{}\n", clean_path));
        out.push_str(&format!("@@ -0,0 +1,{} @@\n", new_lines.len()));
        for l in &new_lines {
            out.push('+');
            out.push_str(l);
            out.push('\n');
        }
        return out;
    }

    out.push_str(&format!("--- a/{}\n", clean_path));
    out.push_str(&format!("+++ b/{}\n", clean_path));

    // 先裁切公共前缀和后缀，缩小比较区间
    let mut prefix = 0usize;
    let min_len = old_lines.len().min(new_lines.len());
    while prefix < min_len && old_lines[prefix] == new_lines[prefix] {
        prefix += 1;
    }
    let mut suffix = 0usize;
    while suffix < (min_len - prefix)
        && old_lines[old_lines.len() - 1 - suffix] == new_lines[new_lines.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let old_mid = &old_lines[prefix..old_lines.len() - suffix];
    let new_mid = &new_lines[prefix..new_lines.len() - suffix];

    if old_mid.is_empty() && new_mid.is_empty() {
        return out;
    }

    // 中间变动区适中时使用精确 LCS 算增删行，过大时退化为整块替换以保 O(N) 性能
    let ctx_before = prefix.saturating_sub(3);
    let ctx_after_end_old = (old_lines.len() - suffix + 3).min(old_lines.len());
    let ctx_after_end_new = (new_lines.len() - suffix + 3).min(new_lines.len());
    let old_count = ctx_after_end_old - ctx_before;
    let new_count = ctx_after_end_new - ctx_before;

    out.push_str(&format!(
        "@@ -{},{} +{},{} @@\n",
        ctx_before + 1,
        old_count,
        ctx_before + 1,
        new_count
    ));
    for l in &old_lines[ctx_before..prefix] {
        out.push(' ');
        out.push_str(l);
        out.push('\n');
    }

    if old_mid.len() * new_mid.len() <= 200_000 {
        let m = old_mid.len();
        let n = new_mid.len();
        let mut dp = vec![vec![0u32; n + 1]; m + 1];
        for i in (0..m).rev() {
            for j in (0..n).rev() {
                if old_mid[i] == new_mid[j] {
                    dp[i][j] = dp[i + 1][j + 1] + 1;
                } else {
                    dp[i][j] = dp[i + 1][j].max(dp[i][j + 1]);
                }
            }
        }
        let (mut i, mut j) = (0usize, 0usize);
        while i < m && j < n {
            if old_mid[i] == new_mid[j] {
                out.push(' ');
                out.push_str(old_mid[i]);
                out.push('\n');
                i += 1;
                j += 1;
            } else if dp[i + 1][j] >= dp[i][j + 1] {
                out.push('-');
                out.push_str(old_mid[i]);
                out.push('\n');
                i += 1;
            } else {
                out.push('+');
                out.push_str(new_mid[j]);
                out.push('\n');
                j += 1;
            }
        }
        while i < m {
            out.push('-');
            out.push_str(old_mid[i]);
            out.push('\n');
            i += 1;
        }
        while j < n {
            out.push('+');
            out.push_str(new_mid[j]);
            out.push('\n');
            j += 1;
        }
    } else {
        for l in old_mid {
            out.push('-');
            out.push_str(l);
            out.push('\n');
        }
        for l in new_mid {
            out.push('+');
            out.push_str(l);
            out.push('\n');
        }
    }

    for l in &old_lines[old_lines.len() - suffix..ctx_after_end_old] {
        out.push(' ');
        out.push_str(l);
        out.push('\n');
    }
    out
}

pub fn extract_acp_image_data_url(update: &Value) -> Option<String> {
    let content = update.get("content")?;
    let extract_obj = |obj: &Value| -> Option<String> {
        if obj.get("type").and_then(|v| v.as_str()) != Some("image") {
            return None;
        }
        if let Some(url) = obj.get("url").and_then(|v| v.as_str()) {
            if url.starts_with("data:image/") {
                return Some(url.to_string());
            }
        }
        let data = obj.get("data").and_then(|v| v.as_str())?;
        let mime = obj
            .get("mimeType")
            .and_then(|v| v.as_str())
            .unwrap_or("image/png");
        if data.is_empty() || !mime.starts_with("image/") {
            return None;
        }
        Some(format!("data:{};base64,{}", mime, data))
    };

    if content.is_object() {
        return extract_obj(content);
    }
    if let Some(arr) = content.as_array() {
        for item in arr {
            if let Some(url) = extract_obj(item) {
                return Some(url);
            }
        }
    }
    None
}

pub fn extract_acp_text(update: &Value) -> String {
    if let Some(t) = update
        .get("content")
        .and_then(|c| c.get("text"))
        .and_then(|v| v.as_str())
    {
        return t.to_string();
    }
    if let Some(arr) = update.get("content").and_then(|c| c.as_array()) {
        return arr
            .iter()
            .filter_map(|item| item.get("text").and_then(|t| t.as_str()))
            .collect::<Vec<_>>()
            .join("");
    }
    String::new()
}

pub fn extract_subagent_launch_meta(text: &str) -> Option<(Option<String>, Option<String>)> {
    let mut conv_id: Option<String> = None;
    let mut log_path: Option<String> = None;

    if let Some(start) = text.find('{') {
        if let Some(end) = text[start..].find('}') {
            if let Ok(obj) = serde_json::from_str::<Value>(&text[start..=start + end]) {
                if let Some(cid) = obj.get("conversationId").and_then(|v| v.as_str()) {
                    if !cid.trim().is_empty() {
                        conv_id = Some(cid.trim().to_string());
                    }
                }
                if let Some(uri) = obj.get("logAbsoluteUri").and_then(|v| v.as_str()) {
                    let clean = uri.trim().strip_prefix("file://").unwrap_or(uri.trim());
                    if clean.starts_with('/') {
                        log_path = Some(clean.to_string());
                    }
                }
            }
        }
    }

    if conv_id.is_none() {
        for line in text.lines() {
            if let Some(idx) = line.find("\"conversationId\"") {
                let rest = &line[idx + "\"conversationId\"".len()..];
                if let Some(colon) = rest.find(':') {
                    let val = rest[colon + 1..]
                        .trim()
                        .trim_matches(|c| matches!(c, '"' | ',' | ' ' | '}'));
                    if !val.is_empty() && val.len() <= 128 {
                        conv_id = Some(val.to_string());
                        break;
                    }
                }
            }
        }
    }
    if log_path.is_none() {
        if let Some(idx) = text.find("file://") {
            let raw_uri = text[idx + "file://".len()..]
                .split_whitespace()
                .next()
                .unwrap_or("")
                .trim_matches(|c| matches!(c, '"' | '\'' | ')' | ',' | ';' | '}'));
            if raw_uri.starts_with('/') {
                log_path = Some(raw_uri.to_string());
            }
        }
    }

    if conv_id.is_none() && log_path.is_none() {
        None
    } else {
        Some((conv_id, log_path))
    }
}

/// 从父会话 transcript.jsonl 反查第 target_index 个 invoke_subagent 的角色、指令、conversationId 与 logPath
pub fn find_subagent_in_parent_transcript(
    parent_jsonl: &str,
    target_index: usize,
    role_hint: Option<&str>,
) -> Option<Value> {
    #[derive(Clone, Default)]
    struct LaunchRec {
        role: Option<String>,
        agent_type: Option<String>,
        model: Option<String>,
        prompt: Option<String>,
        conv_id: Option<String>,
        log_path: Option<String>,
    }

    let mut launches: Vec<LaunchRec> = Vec::new();
    for raw in parent_jsonl.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(obj) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        if let Some(tcs) = obj.get("tool_calls").and_then(|v| v.as_array()) {
            for tc in tcs {
                if tc.get("name").and_then(|v| v.as_str()) != Some("invoke_subagent") {
                    continue;
                }
                let args = tc.get("args").unwrap_or(&Value::Null);
                launches.push(LaunchRec {
                    role: args.get("Role").and_then(|v| v.as_str()).map(|s| s.trim().to_string()),
                    agent_type: args.get("TypeName").and_then(|v| v.as_str()).map(|s| s.trim().to_string()),
                    model: args.get("Model").and_then(|v| v.as_str()).map(|s| s.trim().to_string()),
                    prompt: args.get("Prompt").and_then(|v| v.as_str()).map(|s| s.trim().chars().take(360).collect()),
                    conv_id: None,
                    log_path: None,
                });
            }
        }
        if let Some(content) = obj.get("content").and_then(|v| v.as_str()) {
            if content.contains("Created the following subagent") || content.contains("\"conversationId\"") {
                if let Some((cid, lp)) = extract_subagent_launch_meta(content) {
                    if let Some(slot) = launches.iter_mut().find(|r| r.conv_id.is_none() && r.log_path.is_none()) {
                        slot.conv_id = cid;
                        slot.log_path = lp;
                    } else if cid.is_some() || lp.is_some() {
                        launches.push(LaunchRec {
                            conv_id: cid,
                            log_path: lp,
                            ..Default::default()
                        });
                    }
                }
            }
        }
    }

    if launches.is_empty() {
        return None;
    }
    let chosen = if let Some(hint) = role_hint.map(str::trim).filter(|s| !s.is_empty()) {
        launches
            .iter()
            .rev()
            .find(|r| r.role.as_deref() == Some(hint))
            .or_else(|| launches.get(target_index))
            .or_else(|| launches.last())
    } else {
        launches.get(target_index).or_else(|| launches.last())
    }?;

    Some(json!({
        "role": chosen.role,
        "agentType": chosen.agent_type,
        "model": chosen.model,
        "prompt": chosen.prompt,
        "conversationId": chosen.conv_id,
        "logPath": chosen.log_path
    }))
}

fn format_hms_from_iso(raw: Option<&str>) -> String {
    let Some(s) = raw else { return String::new() };
    if let Ok(dt) = DateTime::parse_from_rfc3339(s.trim()) {
        return dt.format("%H:%M:%S").to_string();
    }
    String::new()
}

fn describe_subagent_tool_call(tc: &Value) -> String {
    let name = tc.get("name").and_then(|v| v.as_str()).unwrap_or("tool");
    let args = tc.get("args").unwrap_or(&Value::Null);
    match name {
        "run_command" => {
            let summary = args
                .get("toolSummary")
                .or_else(|| args.get("CommandLine"))
                .and_then(|v| v.as_str())
                .unwrap_or("执行命令");
            format!("命令 · {}", summary.chars().take(60).collect::<String>())
        }
        "read_file" => {
            let p = args.get("Path").and_then(|v| v.as_str()).unwrap_or("");
            let base = p.rsplit('/').next().unwrap_or(p);
            format!("读取 · {}", base)
        }
        "write_file" | "edit_file" => {
            let p = args.get("Path").and_then(|v| v.as_str()).unwrap_or("");
            let base = p.rsplit('/').next().unwrap_or(p);
            format!("修改 · {}", base)
        }
        "search_web" => {
            let q = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
            format!("联网搜索 · {}", q.chars().take(48).collect::<String>())
        }
        "send_message" => "向主代理汇报结果".to_string(),
        other => other.to_string(),
    }
}

/// 解析子 Agent 的 transcript.jsonl，返回结构化的实时进度、步骤计数、时间线与最新内容
pub fn parse_subagent_transcript(jsonl: &str, modified_at_ms: Option<i64>) -> Value {
    let mut step_count = 0usize;
    let mut tool_call_count = 0usize;
    let mut model: Option<String> = None;
    let mut latest_thinking = String::new();
    let mut latest_output = String::new();
    let mut current_action = String::new();
    let mut recent_events: Vec<Value> = Vec::new();
    let mut sent_report = false;
    let mut last_planner_done_without_tools = false;
    let mut has_error = false;

    for raw in jsonl.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(obj) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let kind = obj.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let status = obj.get("status").and_then(|v| v.as_str()).unwrap_or("");
        let time_str = format_hms_from_iso(obj.get("created_at").and_then(|v| v.as_str()));
        if status.eq_ignore_ascii_case("ERROR") || status.eq_ignore_ascii_case("FAILED") {
            has_error = true;
        }
        if let Some(m) = obj.get("model").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            model = Some(m.to_string());
        }

        if kind == "PLANNER_RESPONSE" {
            step_count += 1;
            let thinking = obj.get("thinking").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !thinking.is_empty() {
                latest_thinking = thinking.chars().take(420).collect();
                let preview: String = thinking.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(90).collect();
                current_action = format!("思考 · {}", preview);
                recent_events.push(json!({
                    "kind": "thinking",
                    "title": "思考分析",
                    "detail": preview,
                    "time": time_str
                }));
            }
            let tcs = obj.get("tool_calls").and_then(|v| v.as_array());
            let has_tools = tcs.map(|a| !a.is_empty()).unwrap_or(false);
            if let Some(arr) = tcs {
                for tc in arr {
                    tool_call_count += 1;
                    if tc.get("name").and_then(|v| v.as_str()) == Some("send_message") {
                        sent_report = true;
                    }
                    let desc = describe_subagent_tool_call(tc);
                    current_action = desc.clone();
                    recent_events.push(json!({
                        "kind": "tool",
                        "title": desc,
                        "detail": "",
                        "time": time_str
                    }));
                }
            }
            let content = obj.get("content").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !content.is_empty() {
                latest_output = content.chars().take(1200).collect();
                let preview: String = content.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(100).collect();
                recent_events.push(json!({
                    "kind": "message",
                    "title": if has_tools { "阶段说明" } else { "执行汇报" },
                    "detail": preview,
                    "time": time_str
                }));
            }
            last_planner_done_without_tools = !has_tools && status.eq_ignore_ascii_case("DONE");
        }
    }

    if recent_events.len() > 10 {
        let keep_from = recent_events.len() - 10;
        recent_events = recent_events.split_off(keep_from);
    }

    let now_ms = Utc::now().timestamp_millis();
    let recently_active = modified_at_ms
        .map(|m| now_ms.saturating_sub(m) < 45_000)
        .unwrap_or(false);

    let state_str = if has_error && !recently_active {
        "failed"
    } else if last_planner_done_without_tools || (sent_report && !recently_active) {
        "completed"
    } else if step_count == 0 || recently_active || !last_planner_done_without_tools {
        if !recently_active && !latest_output.is_empty() {
            "completed"
        } else {
            "running"
        }
    } else {
        "completed"
    };

    json!({
        "status": state_str,
        "model": model,
        "stepCount": step_count,
        "toolCallCount": tool_call_count,
        "currentAction": if current_action.is_empty() { Value::Null } else { json!(current_action) },
        "latestThinking": if latest_thinking.is_empty() { Value::Null } else { json!(latest_thinking) },
        "latestOutput": if latest_output.is_empty() { Value::Null } else { json!(latest_output) },
        "recentEvents": recent_events
    })
}

pub fn extract_background_task_meta(text: &str) -> Option<Value> {
    let mut task_id: Option<String> = None;
    let mut log_path: Option<String> = None;
    let mut running: Option<bool> = None;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if task_id.is_none() {
            if let Some(idx) = line.find("task id:") {
                let id = line[idx + "task id:".len()..].trim().trim_matches('"');
                if !id.is_empty() {
                    task_id = Some(id.to_string());
                    running.get_or_insert(true);
                }
            } else if let Some(rest) = line.strip_prefix("Task:") {
                let id = rest.trim().trim_matches('"');
                if !id.is_empty() {
                    task_id = Some(id.to_string());
                }
            }
        }
        if log_path.is_none() {
            if let Some(idx) = line.find("file://") {
                let raw_uri = line[idx + "file://".len()..]
                    .split_whitespace()
                    .next()
                    .unwrap_or("")
                    .trim_matches(|c| matches!(c, '"' | '\'' | ')' | ',' | ';'));
                if raw_uri.starts_with('/') {
                    log_path = Some(raw_uri.to_string());
                }
            }
        }
        let lower = line.to_ascii_lowercase();
        if lower.contains("status: running") || lower.contains("running as a background task") {
            running = Some(true);
        } else if lower.contains("status: completed")
            || lower.contains("status: failed")
            || lower.contains("status: canceled")
            || lower.contains("status: cancelled")
            || lower.contains("was canceled")
            || lower.contains("finished with result")
        {
            running = Some(false);
        }
    }

    if task_id.is_none() && log_path.is_none() {
        return None;
    }
    Some(json!({
        "taskId": task_id,
        "logPath": log_path,
        "running": running.unwrap_or(false)
    }))
}

pub fn map_acp_tool_call(update: &Value) -> Value {
    let tool_id = update
        .get("toolCallId")
        .and_then(|v| v.as_str())
        .unwrap_or("agy-tool")
        .to_string();
    let raw_title = update
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let raw_cmd_line = update
        .pointer("/args/CommandLine")
        .or_else(|| update.pointer("/rawInput/CommandLine"))
        .or_else(|| update.pointer("/args/command"))
        .or_else(|| update.pointer("/rawInput/command"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let raw_summary = update
        .pointer("/args/toolSummary")
        .or_else(|| update.pointer("/rawInput/toolSummary"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(raw_title);
    let title = raw_title.or(raw_cmd_line).unwrap_or("工具调用");
    let kind = update
        .get("kind")
        .and_then(|v| v.as_str())
        .unwrap_or("other");
    let tool_name = update
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let status = update
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("inProgress");
    let mapped_status = match status {
        "completed" => "completed",
        "failed" | "error" => "failed",
        _ => "inProgress",
    };

    // 文件修改类工具（write_file / edit_file / kind == "edit"）映射为标准 fileChange 并构造 Unified Diff
    let diff_entries: Vec<&Value> = update
        .get("content")
        .and_then(|c| c.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|x| x.get("type").and_then(|t| t.as_str()) == Some("diff"))
                .collect()
        })
        .unwrap_or_default();

    if kind == "edit"
        || !diff_entries.is_empty()
        || matches!(tool_name, "write_file" | "edit_file")
    {
        let mut changes = Vec::new();
        for entry in &diff_entries {
            let path = entry
                .get("path")
                .and_then(|v| v.as_str())
                .or_else(|| {
                    update
                        .get("locations")
                        .and_then(|l| l.as_array())
                        .and_then(|a| a.first())
                        .and_then(|o| o.get("path"))
                        .and_then(|v| v.as_str())
                })
                .unwrap_or(title);
            let old_text = entry.get("oldText").and_then(|v| v.as_str());
            let new_text = entry.get("newText").and_then(|v| v.as_str()).unwrap_or("");
            let is_add = old_text.map(|s| s.is_empty()).unwrap_or(true);
            let unified = build_unified_diff(path, old_text, new_text);
            changes.push(json!({
                "path": path,
                "kind": if is_add { json!({ "type": "add" }) } else { json!({ "type": "update" }) },
                "diff": unified
            }));
        }

        if changes.is_empty() {
            if let Some(loc_path) = update
                .get("locations")
                .and_then(|l| l.as_array())
                .and_then(|a| a.first())
                .and_then(|o| o.get("path"))
                .and_then(|v| v.as_str())
                .or_else(|| {
                    update
                        .get("args")
                        .and_then(|a| a.get("Path"))
                        .and_then(|v| v.as_str())
                })
            {
                let content_str = update
                    .get("args")
                    .and_then(|a| a.get("Content").or_else(|| a.get("Replacement")))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let unified = if !content_str.is_empty() {
                    build_unified_diff(loc_path, None, content_str)
                } else {
                    String::new()
                };
                changes.push(json!({
                    "path": loc_path,
                    "kind": { "type": "update" },
                    "diff": unified
                }));
            }
        }

        return json!({
            "id": tool_id,
            "type": "fileChange",
            "status": mapped_status,
            "changes": changes
        });
    }

    let output_text = update
        .get("rawOutput")
        .map(|v| {
            if let Some(s) = v.as_str() {
                s.to_string()
            } else {
                serde_json::to_string_pretty(v).unwrap_or_default()
            }
        })
        .or_else(|| {
            update.get("content").and_then(|c| c.as_array()).map(|arr| {
                arr.iter()
                    .filter_map(|e| {
                        e.get("content")
                            .and_then(|inner| inner.get("text"))
                            .and_then(|t| t.as_str())
                            .or_else(|| e.get("text").and_then(|t| t.as_str()))
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            })
        });

    let location_path = update
        .get("locations")
        .and_then(|l| l.as_array())
        .and_then(|a| a.first())
        .and_then(|o| o.get("path"))
        .and_then(|v| v.as_str())
        .unwrap_or(title);

    let command_val = match raw_cmd_line.or(raw_title) {
        Some(c) => json!(c),
        None => Value::Null,
    };

    // 识别子 Agent 调用（invoke_subagent），映射为标准 collabAgentToolCall 以便前端展示实时子代理进度卡片
    let is_subagent = tool_name == "invoke_subagent"
        || raw_title.map(|t| t.contains("invoke_subagent")).unwrap_or(false)
        || output_text
            .as_deref()
            .map(|s| s.contains("Created the following subagent"))
            .unwrap_or(false);
    if is_subagent {
        let args = update
            .get("args")
            .or_else(|| update.get("rawInput"))
            .unwrap_or(&Value::Null);
        let role = args
            .get("Role")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let agent_type = args
            .get("TypeName")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let model = args
            .get("Model")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let prompt = args
            .get("Prompt")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let (conv_id, log_path) = output_text
            .as_deref()
            .and_then(extract_subagent_launch_meta)
            .unwrap_or((None, None));
        let display_agent = role.or(agent_type).unwrap_or("子代理");
        return json!({
            "id": tool_id,
            "type": "collabAgentToolCall",
            "tool": "invoke_subagent",
            "status": mapped_status,
            "agentPath": display_agent,
            "kind": agent_type.map(|s| json!(s)).unwrap_or(Value::Null),
            "model": model.map(|s| json!(s)).unwrap_or(Value::Null),
            "prompt": prompt.map(|s| json!(s)).unwrap_or(Value::Null),
            "agentThreadId": conv_id.map(|s| json!(s)).unwrap_or(Value::Null),
            "logPath": log_path.map(|s| json!(s)).unwrap_or(Value::Null),
            "aggregatedOutput": output_text.filter(|s| !s.is_empty())
        });
    }

    let bg_meta = output_text
        .as_deref()
        .and_then(extract_background_task_meta);

    let command_actions = match kind {
        "read" => json!([{ "type": "read", "command": title, "name": location_path, "path": location_path }]),
        "search" => json!([{ "type": "search", "command": title, "query": title, "path": location_path }]),
        _ => {
            if raw_cmd_line.is_some() || raw_title.is_some() {
                json!([{ "type": "unknown", "command": raw_cmd_line.or(raw_title).unwrap_or(title) }])
            } else {
                Value::Null
            }
        }
    };

    json!({
        "id": tool_id,
        "type": "commandExecution",
        "command": command_val,
        "toolSummary": raw_summary.map(|s| json!(s)).unwrap_or(Value::Null),
        "status": mapped_status,
        "commandActions": command_actions,
        "aggregatedOutput": output_text.filter(|s| !s.is_empty()),
        "backgroundTask": bg_meta.unwrap_or(Value::Null)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_map_invoke_subagent_and_parse_subagent_transcript() {
        let item = map_acp_tool_call(&json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "sub-1",
            "name": "invoke_subagent",
            "title": "Run invoke_subagent",
            "args": {
                "Role": "源码审计专员",
                "TypeName": "research",
                "Model": "flash",
                "Prompt": "检查相对路径解析逻辑"
            },
            "status": "completed",
            "rawOutput": "Created the following subagent:\n{\"conversationId\":\"sub-conv-42\",\"logAbsoluteUri\":\"file:///tmp/brain/sub-conv-42/transcript.jsonl\"}"
        }));
        assert_eq!(item["type"], "collabAgentToolCall");
        assert_eq!(item["agentPath"], "源码审计专员");
        assert_eq!(item["agentThreadId"], "sub-conv-42");
        assert_eq!(item["logPath"], "/tmp/brain/sub-conv-42/transcript.jsonl");

        let parent_jsonl = concat!(
            "{\"type\":\"PLANNER_RESPONSE\",\"tool_calls\":[{\"name\":\"invoke_subagent\",\"args\":{\"Role\":\"前端排查员\",\"TypeName\":\"research\",\"Prompt\":\"查文件点击\"}}]}\n",
            "{\"type\":\"GENERIC\",\"content\":\"Created the following subagent:\\n{\\\"conversationId\\\":\\\"sub-99\\\",\\\"logAbsoluteUri\\\":\\\"file:///tmp/sub-99.jsonl\\\"}\"}\n"
        );
        let found = find_subagent_in_parent_transcript(parent_jsonl, 0, None).unwrap();
        assert_eq!(found["role"], "前端排查员");
        assert_eq!(found["conversationId"], "sub-99");
        assert_eq!(found["logPath"], "/tmp/sub-99.jsonl");

        let sub_jsonl = concat!(
            "{\"type\":\"PLANNER_RESPONSE\",\"status\":\"DONE\",\"created_at\":\"2027-01-02T14:20:01+08:00\",\"thinking\":\"先检查目录结构\",\"tool_calls\":[{\"name\":\"read_file\",\"args\":{\"Path\":\"/repo/src/App.tsx\"}}]}\n",
            "{\"type\":\"PLANNER_RESPONSE\",\"status\":\"DONE\",\"created_at\":\"2027-01-02T14:20:09+08:00\",\"content\":\"已定位根因并汇报主代理\",\"tool_calls\":[]}\n"
        );
        let snap = parse_subagent_transcript(sub_jsonl, None);
        assert_eq!(snap["status"], "completed");
        assert_eq!(snap["stepCount"], 2);
        assert_eq!(snap["toolCallCount"], 1);
        assert_eq!(snap["latestOutput"], "已定位根因并汇报主代理");
        assert!(snap["recentEvents"].as_array().unwrap().len() >= 3);
    }

    #[test]
    fn test_extract_background_task_meta_and_preserve_command() {
        let mut collector = AcpReplayCollector::new();
        collector.push_update(&json!({
            "sessionUpdate": "user_message_chunk",
            "content": { "text": "跑一下打包" }
        }));
        collector.push_update(&json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "cmd-1",
            "name": "run_command",
            "title": "打包校验",
            "args": {
                "CommandLine": "bash scripts/package-macos.sh",
                "toolSummary": "打包校验"
            },
            "status": "inProgress"
        }));
        collector.push_update(&json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": "cmd-1",
            "status": "completed",
            "rawOutput": "Tool is running as a background task with task id: conv-1/task-24\nTask logs are available at: file:///Users/momo/.gemini/antigravity/brain/conv-1/.system_generated/tasks/task-24.log\nLog output:\ncompiling...\n"
        }));
        let turns = collector.finish();
        assert_eq!(turns.len(), 1);
        let cmd = turns[0]["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|it| it["id"] == "cmd-1")
            .unwrap();
        assert_eq!(cmd["command"], "bash scripts/package-macos.sh");
        assert_eq!(cmd["toolSummary"], "打包校验");
        assert_eq!(cmd["backgroundTask"]["taskId"], "conv-1/task-24");
        assert_eq!(
            cmd["backgroundTask"]["logPath"],
            "/Users/momo/.gemini/antigravity/brain/conv-1/.system_generated/tasks/task-24.log"
        );
        assert_eq!(cmd["backgroundTask"]["running"], true);
    }

    #[test]
    fn test_parse_agy_models_and_usage() {
        let models_txt = "Fetching available models...\ngemini-4-neon-high\tGemini Neon (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n";
        let models = parse_agy_models_output(models_txt);
        assert_eq!(models.len(), 2);
        assert_eq!(models[0]["id"], "gemini-4-neon-high");
        assert_eq!(models[0]["isDefault"], true);

        let usage_txt = "Gemini Models\tWeekly Limit Remaining\t99%\t2026-12-30T11:10:01Z\nGemini Models\tFive Hour Limit Remaining\t97%\t2026-12-29T09:05:50Z\nClaude and GPT models\tFive Hour Limit Remaining\t100%\n";
        let limits = parse_agy_usage_output(usage_txt).unwrap();
        assert_eq!(limits["rateLimits"]["primary"]["usedPercent"], 3);
        assert_eq!(limits["rateLimits"]["secondary"]["usedPercent"], 1);
        assert!(limits["rateLimitsByLimitId"]["Claude and GPT models"].is_object());
    }

    #[test]
    fn test_parse_agy_mcp_redacts_query_keys() {
        let raw = "NAME TYPE STATUS COMMAND/URL\ndingtalk-docs http enabled https://mcp-gw.dingtalk.com/server/abc?key=secret_xyz\n";
        let parsed = parse_agy_mcp_list(raw);
        let serialized = serde_json::to_string(&parsed).unwrap();
        assert!(!serialized.contains("secret_xyz"));
        assert!(serialized.contains("[REDACTED]"));
    }

    #[test]
    fn test_acp_replay_steps_and_file_diff() {
        let mut collector = AcpReplayCollector::new();
        collector.push_update(&json!({
            "sessionUpdate": "user_message_chunk",
            "content": { "text": "归档第 4 章" }
        }));
        collector.push_update(&json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "c1",
            "name": "update_focus",
            "args": { "focus": "归档中" },
            "status": "completed"
        }));
        collector.push_update(&json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "c2",
            "name": "update_steps",
            "args": {
                "steps": [
                    { "status": "done", "title": "Archive Chapter 4" },
                    { "status": "done", "title": "Update project-notes.md" }
                ]
            },
            "status": "completed"
        }));
        collector.push_update(&json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "c3",
            "name": "write_file",
            "kind": "edit",
            "status": "completed",
            "locations": [{ "path": "/Users/devuser/docs/project-notes.md" }],
            "content": [{
                "type": "diff",
                "path": "/Users/devuser/docs/project-notes.md",
                "oldText": "line1\nold2\n",
                "newText": "line1\nnew2\nadded3\n"
            }]
        }));
        collector.push_update(&json!({
            "sessionUpdate": "agent_message_chunk",
            "content": { "text": "完成归档" }
        }));

        let turns = collector.finish();
        assert_eq!(turns.len(), 1);
        let turn = &turns[0];
        let steps = turn["plan"]["steps"].as_array().unwrap();
        assert_eq!(steps.len(), 2);
        assert_eq!(steps[0]["status"], "completed");
        assert_eq!(steps[1]["step"], "Update project-notes.md");

        // update_focus 不应混入 items
        let items = turn["items"].as_array().unwrap();
        assert!(!items.iter().any(|it| it["command"] == "Run update_focus"));
        // write_file 应映射为 fileChange 且自动拼装 turnDiff
        let fc = items.iter().find(|it| it["type"] == "fileChange").unwrap();
        assert_eq!(fc["changes"][0]["path"], "/Users/devuser/docs/project-notes.md");
        let diff = turn["turnDiff"].as_str().unwrap();
        assert!(diff.contains("-old2"));
        assert!(diff.contains("+new2"));
        assert!(diff.contains("+added3"));
    }

    #[test]
    fn test_acp_live_snapshot_is_non_destructive() {
        let mut collector = AcpReplayCollector::new();
        collector.push_update(&json!({
            "sessionUpdate": "user_message_chunk",
            "content": { "text": "检查日志" }
        }));
        collector.push_update(&json!({
            "sessionUpdate": "agent_thought_chunk",
            "content": { "text": "正在定位根因" }
        }));

        // 第一次读取运行中快照：不破坏内部状态，思考摘要保持 inProgress
        let snap1 = collector
            .snapshot_turn("agy-turn-live-1", "inProgress", None, None)
            .expect("live snapshot should exist");
        assert_eq!(snap1["id"], "agy-turn-live-1");
        assert_eq!(snap1["status"], "inProgress");
        let items1 = snap1["items"].as_array().unwrap();
        assert_eq!(items1.len(), 2);
        assert_eq!(items1[1]["type"], "reasoning");
        assert_eq!(items1[1]["status"], "inProgress");

        // 继续增量追加答复内容后再读取完成态快照
        collector.push_update(&json!({
            "sessionUpdate": "agent_message_chunk",
            "content": { "text": "已定位完成" }
        }));
        let snap2 = collector
            .snapshot_turn("agy-turn-live-1", "completed", Some(1850), None)
            .expect("completed snapshot should exist");
        assert_eq!(snap2["status"], "completed");
        assert_eq!(snap2["durationMs"], 1850);
        let items2 = snap2["items"].as_array().unwrap();
        assert_eq!(items2.len(), 3);
        assert_eq!(items2[2]["type"], "agentMessage");
        assert_eq!(items2[2]["text"], "已定位完成");
    }

    #[test]
    fn test_acp_replay_preserves_user_images() {
        let mut collector = AcpReplayCollector::new();
        collector.push_update(&json!({
            "sessionUpdate": "user_message_chunk",
            "content": {
                "type": "image",
                "mimeType": "image/png",
                "data": "iVBORw0KGgo="
            }
        }));
        collector.push_update(&json!({
            "sessionUpdate": "user_message_chunk",
            "content": { "type": "text", "text": "看看这张截图" }
        }));
        let turns = collector.finish();
        assert_eq!(turns.len(), 1);
        let content = turns[0]["items"][0]["content"].as_array().unwrap();
        assert_eq!(content.len(), 2);
        assert_eq!(content[0]["type"], "image");
        assert_eq!(content[0]["url"], "data:image/png;base64,iVBORw0KGgo=");
        assert_eq!(content[1]["type"], "text");
        assert_eq!(content[1]["text"], "看看这张截图");
    }

    #[test]
    fn test_acp_replay_filters_out_cross_project_file_changes() {
        let mut collector = AcpReplayCollector::with_scope(
            Some("/home/momo/dev/fproject-api".to_string()),
            Some("sid-fproject".to_string()),
        );
        collector.push_update(&json!({
            "sessionUpdate": "user_message_chunk",
            "content": { "text": "修改接口" }
        }));
        // 模拟跨项目串入的其他项目文件修改，应被直接丢弃
        collector.push_update(&json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "tc-other",
            "name": "write_file",
            "kind": "edit",
            "status": "completed",
            "content": [{
                "type": "diff",
                "path": "/Users/momo/xs/春水/books/交接.json",
                "oldText": "",
                "newText": "{}"
            }]
        }));
        // 本项目内的修改应正常保留
        collector.push_update(&json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "tc-valid",
            "name": "edit_file",
            "kind": "edit",
            "status": "completed",
            "content": [{
                "type": "diff",
                "path": "/home/momo/dev/fproject-api/app/models/im/message.php",
                "oldText": "a",
                "newText": "b"
            }]
        }));
        // 本会话 brain 目录下的设计文档应正常保留
        collector.push_update(&json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "tc-brain",
            "name": "write_file",
            "kind": "edit",
            "status": "completed",
            "content": [{
                "type": "diff",
                "path": "/home/momo/.gemini/antigravity-cli/brain/sid-fproject/design.md",
                "oldText": "",
                "newText": "# 设计"
            }]
        }));

        let turns = collector.finish();
        assert_eq!(turns.len(), 1);
        let diff = turns[0]["turnDiff"].as_str().unwrap();
        assert!(!diff.contains("交接.json"));
        assert!(diff.contains("home/momo/dev/fproject-api/app/models/im/message.php"));
        assert!(diff.contains("sid-fproject/design.md"));
    }

    #[test]
    fn test_parse_and_apply_agy_transcript_timings() {
        let jsonl = r#"
{"source":"USER_EXPLICIT","type":"USER_INPUT","created_at":"2027-01-01T15:25:54Z","content":"<USER_REQUEST>\n帮我看下构建失败的原因\n</USER_REQUEST>"}
{"source":"MODEL","type":"PLANNER_RESPONSE","created_at":"2027-01-01T15:26:05Z","content":""}
{"source":"MODEL","type":"PLANNER_RESPONSE","created_at":"2027-01-01T15:27:10Z","content":"已经定位并修复。"}
{"source":"USER_EXPLICIT","type":"USER_INPUT","created_at":"2027-01-01T15:30:00Z","content":"<USER_REQUEST>\n取消的任务\n</USER_REQUEST>"}
{"source":"USER_EXPLICIT","type":"USER_INPUT","created_at":"2027-01-01T15:40:00Z","content":"<USER_REQUEST>\n再加一个测试\n</USER_REQUEST>"}
{"source":"MODEL","type":"PLANNER_RESPONSE","created_at":"2027-01-01T15:41:30Z","content":"已补充并通过。"}
"#;
        let timings = parse_agy_transcript_turns(jsonl);
        assert_eq!(timings.len(), 3);
        let mut turns = vec![
            json!({"id":"agy-turn-0","status":"completed","items":[{"type":"userMessage","content":[{"type":"text","text":"帮我看下构建失败的原因"}]}]}),
            json!({"id":"agy-turn-1","status":"completed","items":[{"type":"userMessage","content":[{"type":"text","text":"再加一个测试"}]}]}),
        ];
        apply_agy_transcript_timings(&mut turns, &timings);
        assert_eq!(turns[0]["startedAt"], 1798817154);
        assert_eq!(turns[0]["completedAt"], 1798817230);
        assert_eq!(turns[0]["durationMs"], 76000);
        assert_eq!(turns[1]["startedAt"], 1798818000);
        assert_eq!(turns[1]["completedAt"], 1798818090);
    }

    #[test]
    fn test_push_steered_user_message_preserves_live_turn_order() {
        let mut live = AcpReplayCollector::new();
        live.set_started_at(1000);
        live.push_update(&json!({
            "sessionUpdate": "user_message_chunk",
            "content": { "type": "text", "text": "先分析问题" }
        }));
        live.push_update(&json!({
            "sessionUpdate": "agent_thought_chunk",
            "content": { "type": "text", "text": "正在读取代码" }
        }));
        live.push_steered_user_message(json!({
            "id": "u-agy-turn-1-g2",
            "type": "userMessage",
            "startedAtMs": 1005000,
            "content": [{ "type": "text", "text": "不要关闭本地 app" }]
        }));
        live.push_update(&json!({
            "sessionUpdate": "agent_message_chunk",
            "content": { "type": "text", "text": "好的，不会关闭本地 app" }
        }));

        let snap = live
            .snapshot_turn("agy-turn-1", "inProgress", None, None)
            .expect("live turn snapshot");
        let items = snap["items"].as_array().unwrap();
        assert_eq!(items.len(), 4);
        assert_eq!(items[0]["type"], "userMessage");
        assert_eq!(items[1]["type"], "reasoning");
        assert_eq!(items[2]["type"], "userMessage");
        assert_eq!(items[2]["content"][0]["text"], "不要关闭本地 app");
        assert_eq!(items[3]["type"], "agentMessage");
        assert_eq!(items[3]["text"], "好的，不会关闭本地 app");
    }
}

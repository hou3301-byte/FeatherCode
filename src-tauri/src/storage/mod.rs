use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum EnvKind {
    Local,
    Ssh,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum AgentKind {
    #[default]
    Codex,
    Agy,
    Acp,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct EnvironmentOptions {
    pub codex_home: Option<String>,
    pub acp_args: Vec<String>,
    pub persistent: bool,
    pub desktop_only: bool,
    pub lan_only: bool,
    pub work: bool,
    pub muted_projects: Vec<String>,
    pub push: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvProfile {
    pub id: String,
    pub name: String,
    pub kind: EnvKind,
    #[serde(default)]
    pub agent_kind: AgentKind,
    pub ssh_host: Option<String>,
    pub ssh_user: Option<String>,
    pub ssh_port: Option<u16>,
    pub codex_path: Option<String>,
    pub default_cwd: Option<String>,
    #[serde(default)]
    pub options: EnvironmentOptions,
    pub use_daemon_proxy: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceProject {
    pub id: String,
    pub env_id: String,
    pub path: String,
    pub name: String,
    pub pinned: bool,
    pub last_opened_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadLocalMeta {
    pub env_id: String,
    pub thread_id: String,
    pub pinned: bool,
    pub unread_completed: bool,
    pub draft: String,
    pub custom_label: Option<String>,
    pub updated_at: i64,
}

pub struct LocalStore {
    pub(crate) conn: Mutex<Connection>,
}

impl LocalStore {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("无法创建数据目录：{}", e))?;
        }
        let conn = Connection::open(db_path).map_err(|e| format!("打开本地 SQLite 失败：{}", e))?;
        let store = Self {
            conn: Mutex::new(conn),
        };
        store.init_schema()?;
        store.seed_default_profiles()?;
        Ok(store)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS env_profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                kind TEXT NOT NULL,
                agent_kind TEXT NOT NULL DEFAULT 'codex',
                ssh_host TEXT,
                ssh_user TEXT,
                ssh_port INTEGER,
                codex_path TEXT,
                default_cwd TEXT,
                use_daemon_proxy INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workspace_projects (
                id TEXT PRIMARY KEY,
                env_id TEXT NOT NULL,
                path TEXT NOT NULL,
                name TEXT NOT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                last_opened_at INTEGER NOT NULL,
                UNIQUE(env_id, path)
            );
            CREATE TABLE IF NOT EXISTS thread_local_meta (
                env_id TEXT NOT NULL,
                thread_id TEXT NOT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                unread_completed INTEGER NOT NULL DEFAULT 0,
                draft TEXT NOT NULL DEFAULT '',
                custom_label TEXT,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (env_id, thread_id)
            );
            CREATE TABLE IF NOT EXISTS thread_projects (
                env_id TEXT NOT NULL,
                thread_id TEXT NOT NULL,
                cwd TEXT NOT NULL,
                PRIMARY KEY (env_id, thread_id)
            );
            CREATE TABLE IF NOT EXISTS scheduled_jobs (id TEXT PRIMARY KEY,env_id TEXT NOT NULL,data TEXT NOT NULL);
            CREATE TRIGGER IF NOT EXISTS remove_schedules AFTER DELETE ON env_profiles
                BEGIN DELETE FROM scheduled_jobs WHERE env_id=OLD.id; END;
            CREATE TABLE IF NOT EXISTS app_preferences (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS turn_timestamps (
                env_id TEXT NOT NULL,
                thread_id TEXT NOT NULL,
                turn_key TEXT NOT NULL,
                started_at INTEGER,
                completed_at INTEGER,
                duration_ms INTEGER,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (env_id, thread_id, turn_key)
            );
            "#,
        )
        .map_err(|e| format!("初始化 SQLite 表结构失败：{}", e))?;
        if conn.prepare("SELECT options FROM env_profiles LIMIT 0").is_err() {
            conn.execute("ALTER TABLE env_profiles ADD COLUMN options TEXT NOT NULL DEFAULT '{}'", [])
                .map_err(|e| e.to_string())?;
        }
        // 兼容老版本数据库，增量补齐 agent_kind 字段
        let _ = conn.execute(
            "ALTER TABLE env_profiles ADD COLUMN agent_kind TEXT NOT NULL DEFAULT 'codex'",
            [],
        );
        Ok(())
    }

    fn seed_default_profiles(&self) -> Result<(), String> {
        let existing = self.list_env_profiles()?;
        if !existing.is_empty() {
            return Ok(());
        }
        let now = Utc::now().timestamp();
        let local_home = dirs::home_dir().map(|p| p.to_string_lossy().into_owned());

        let local_codex = EnvProfile {
            id: "env-local-mac".to_string(),
            name: "本机 Mac (Codex)".to_string(),
            kind: EnvKind::Local,
            agent_kind: AgentKind::Codex,
            ssh_host: None,
            ssh_user: None,
            ssh_port: None,
            codex_path: None,
            default_cwd: local_home.clone(),
            options: Default::default(),
            use_daemon_proxy: false,
            created_at: now,
            updated_at: now,
        };
        self.upsert_env_profile(&local_codex)?;

        // 若本机已安装 agy，自动附带一条本机 AGY 环境
        if let Some(home) = dirs::home_dir() {
            if home.join(".local/bin/agy").exists() {
                let agy_local = EnvProfile {
                    id: "env-local-mac-agy".to_string(),
                    name: "本机 Mac (AGY)".to_string(),
                    kind: EnvKind::Local,
                    agent_kind: AgentKind::Agy,
                    ssh_host: None,
                    ssh_user: None,
                    ssh_port: None,
                    codex_path: None,
                    default_cwd: local_home,
                    options: Default::default(),
            use_daemon_proxy: false,
                    created_at: now + 1,
                    updated_at: now + 1,
                };
                self.upsert_env_profile(&agy_local)?;
            }
        }
        Ok(())
    }

    pub fn list_env_profiles(&self) -> Result<Vec<EnvProfile>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, kind, agent_kind, ssh_host, ssh_user, ssh_port, codex_path, default_cwd, use_daemon_proxy, created_at, updated_at, options FROM env_profiles ORDER BY created_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let kind_str: String = row.get(2)?;
                let kind = if kind_str == "ssh" {
                    EnvKind::Ssh
                } else {
                    EnvKind::Local
                };
                let agent_str: String = row.get(3)?;
                let agent_kind = if agent_str == "acp" { AgentKind::Acp } else if agent_str == "agy" {
                    AgentKind::Agy
                } else {
                    AgentKind::Codex
                };
                let port: Option<i64> = row.get(6)?;
                Ok(EnvProfile {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    kind,
                    agent_kind,
                    ssh_host: row.get(4)?,
                    ssh_user: row.get(5)?,
                    ssh_port: port.and_then(|p| u16::try_from(p).ok()),
                    codex_path: row.get(7)?,
                    default_cwd: row.get(8)?,
                    use_daemon_proxy: row.get::<_, i64>(9)? != 0,
                    created_at: row.get(10)?,
                    updated_at: row.get(11)?,
                    options: serde_json::from_str(&row.get::<_,String>(12)?)
                        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(12, rusqlite::types::Type::Text, Box::new(e)))?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r.map_err(|e| e.to_string())?);
        }
        Ok(list)
    }

    pub fn mobile_allowed(&self,id:&str,lan:bool)->bool {
        self.conn.lock().ok().and_then(|db| db.query_row(
            "SELECT options FROM env_profiles WHERE id=?1",[id],|r|r.get::<_,String>(0)).ok())
            .and_then(|s| serde_json::from_str::<EnvironmentOptions>(&s).ok()).is_some_and(|o|!o.desktop_only && (!o.lan_only || lan))
    }

    pub fn get_env_profile(&self, id: &str) -> Result<Option<EnvProfile>, String> {
        let profiles = self.list_env_profiles()?;
        Ok(profiles.into_iter().find(|p| p.id == id))
    }

    pub fn upsert_env_profile(&self, profile: &EnvProfile) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let kind_str = match profile.kind {
            EnvKind::Local => "local",
            EnvKind::Ssh => "ssh",
        };
        let agent_str = match profile.agent_kind {
            AgentKind::Codex => "codex",
            AgentKind::Agy => "agy",
            AgentKind::Acp => "acp",
        };
        conn.execute(
            r#"
            INSERT INTO env_profiles (id, name, kind, agent_kind, ssh_host, ssh_user, ssh_port, codex_path, default_cwd, use_daemon_proxy, created_at, updated_at, options)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                kind = excluded.kind,
                agent_kind = excluded.agent_kind,
                ssh_host = excluded.ssh_host,
                ssh_user = excluded.ssh_user,
                ssh_port = excluded.ssh_port,
                codex_path = excluded.codex_path,
                default_cwd = excluded.default_cwd,
                use_daemon_proxy = excluded.use_daemon_proxy,
                options = excluded.options,
                updated_at = excluded.updated_at
            "#,
            params![
                profile.id,
                profile.name,
                kind_str,
                agent_str,
                profile.ssh_host,
                profile.ssh_user,
                profile.ssh_port.map(i64::from),
                profile.codex_path,
                profile.default_cwd,
                if profile.use_daemon_proxy { 1 } else { 0 },
                profile.created_at,
                profile.updated_at,
                serde_json::to_string(&profile.options).map_err(|e| e.to_string())?,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_env_profile(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute("DELETE FROM env_profiles WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM workspace_projects WHERE env_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM thread_projects WHERE env_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM thread_local_meta WHERE env_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_projects(&self, env_id: &str) -> Result<Vec<WorkspaceProject>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, env_id, path, name, pinned, last_opened_at FROM workspace_projects WHERE env_id = ?1 ORDER BY pinned DESC, last_opened_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![env_id], |row| {
                Ok(WorkspaceProject {
                    id: row.get(0)?,
                    env_id: row.get(1)?,
                    path: row.get(2)?,
                    name: row.get(3)?,
                    pinned: row.get::<_, i64>(4)? != 0,
                    last_opened_at: row.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn upsert_project(&self, project: &WorkspaceProject) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            r#"
            INSERT INTO workspace_projects (id, env_id, path, name, pinned, last_opened_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(env_id, path) DO UPDATE SET
                name = excluded.name,
                pinned = excluded.pinned,
                last_opened_at = excluded.last_opened_at
            "#,
            params![
                project.id,
                project.env_id,
                project.path,
                project.name,
                if project.pinned { 1 } else { 0 },
                project.last_opened_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_project(&self, env_id: &str, path: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "DELETE FROM workspace_projects WHERE env_id = ?1 AND path = ?2",
            params![env_id, path],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    // 与草稿和已读状态分开写入，旧客户端保存会话元数据不会清掉项目归属。
    pub fn set_thread_project(&self, env: &str, thread: &str, cwd: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常")?;
        conn.execute(
            "INSERT INTO thread_projects (env_id, thread_id, cwd) VALUES (?1, ?2, ?3)
             ON CONFLICT(env_id, thread_id) DO UPDATE SET cwd = excluded.cwd",
            params![env, thread, cwd],
        ).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn thread_project(&self, env: &str, thread: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常")?;
        conn.query_row(
            "SELECT cwd FROM thread_projects WHERE env_id = ?1 AND thread_id = ?2",
            params![env, thread], |row| row.get(0),
        ).optional().map_err(|e| e.to_string())
    }

    pub fn thread_projects(&self, env: &str) -> Result<std::collections::HashMap<String, String>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常")?;
        let mut stmt = conn.prepare("SELECT thread_id, cwd FROM thread_projects WHERE env_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([env], |r| Ok((r.get(0)?, r.get(1)?))).map_err(|e| e.to_string())?;
        rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
    }

    pub fn list_thread_meta(&self, env_id: &str) -> Result<Vec<ThreadLocalMeta>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT env_id, thread_id, pinned, unread_completed, draft, custom_label, updated_at FROM thread_local_meta WHERE env_id = ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![env_id], |row| {
                Ok(ThreadLocalMeta {
                    env_id: row.get(0)?,
                    thread_id: row.get(1)?,
                    pinned: row.get::<_, i64>(2)? != 0,
                    unread_completed: row.get::<_, i64>(3)? != 0,
                    draft: row.get(4)?,
                    custom_label: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn upsert_thread_meta(&self, meta: &ThreadLocalMeta) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            r#"
            INSERT INTO thread_local_meta (env_id, thread_id, pinned, unread_completed, draft, custom_label, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(env_id, thread_id) DO UPDATE SET
                pinned = excluded.pinned,
                unread_completed = excluded.unread_completed,
                draft = excluded.draft,
                custom_label = excluded.custom_label,
                updated_at = excluded.updated_at
            "#,
            params![
                meta.env_id,
                meta.thread_id,
                if meta.pinned { 1 } else { 0 },
                if meta.unread_completed { 1 } else { 0 },
                meta.draft,
                meta.custom_label,
                meta.updated_at,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_preference(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut stmt = conn
            .prepare("SELECT value FROM app_preferences WHERE key = ?1")
            .map_err(|e| e.to_string())?;
        let mut rows = stmt.query(params![key]).map_err(|e| e.to_string())?;
        if let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let val: String = row.get(0).map_err(|e| e.to_string())?;
            Ok(Some(val))
        } else {
            Ok(None)
        }
    }

    pub fn set_preference(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "INSERT INTO app_preferences (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn upsert_turn_timestamp(
        &self,
        env_id: &str,
        thread_id: &str,
        turn_key: &str,
        started_at: Option<i64>,
        completed_at: Option<i64>,
        duration_ms: Option<i64>,
    ) -> Result<(), String> {
        if env_id.trim().is_empty() || thread_id.trim().is_empty() || turn_key.trim().is_empty() {
            return Ok(());
        }
        let now = Utc::now().timestamp();
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            r#"
            INSERT INTO turn_timestamps (env_id, thread_id, turn_key, started_at, completed_at, duration_ms, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(env_id, thread_id, turn_key) DO UPDATE SET
                started_at = COALESCE(excluded.started_at, turn_timestamps.started_at),
                completed_at = COALESCE(excluded.completed_at, turn_timestamps.completed_at),
                duration_ms = COALESCE(excluded.duration_ms, turn_timestamps.duration_ms),
                updated_at = excluded.updated_at
            "#,
            params![env_id, thread_id, turn_key, started_at, completed_at, duration_ms, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_turn_timestamps(
        &self,
        env_id: &str,
        thread_id: &str,
    ) -> Result<std::collections::HashMap<String, (Option<i64>, Option<i64>, Option<i64>)>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT turn_key, started_at, completed_at, duration_ms FROM turn_timestamps WHERE env_id = ?1 AND thread_id = ?2",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![env_id, thread_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    (
                        row.get::<_, Option<i64>>(1)?,
                        row.get::<_, Option<i64>>(2)?,
                        row.get::<_, Option<i64>>(3)?,
                    ),
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut out = std::collections::HashMap::new();
        for r in rows {
            let (k, v) = r.map_err(|e| e.to_string())?;
            out.insert(k, v);
        }
        Ok(out)
    }
}

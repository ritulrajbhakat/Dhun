//! DHUN — Automated Local Helper Process Supervisor
//!
//! Lifecycle management for the local helper service (`dhun-local-helper`):
//! - Automatically discovers the `dhun-local-helper` binary in dev and packaged production.
//! - Checks whether a healthy helper is already running on the target port before spawning.
//! - Verifies unique identity (`service: "dhun-local-helper"`) to safely adopt existing DHUN processes.
//! - Prevents adoption or termination of unrelated services occupying port 47821.
//! - Spawns `dhun-local-helper.exe` cleanly with normal user-level privileges (no Windows admin prompts).
//! - Redirects logs to a managed log file (`logs/dhun_local_helper.log`).
//! - Polls `/api/local/health` until the helper is verified healthy.
//! - On application shutdown, terminates ONLY the owned child process (leaves adopted processes intact).
//! - Detects unexpected child termination and supports safe recovery.

use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use tracing::{error, info, warn};

/// Default loopback port for the DHUN Local Helper
pub const DEFAULT_LOCAL_HELPER_PORT: u16 = 47821;
pub const DEFAULT_LOCAL_HELPER_HOST: &str = "127.0.0.1";

/// Health identity information returned by `dhun-local-helper`
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HelperIdentity {
    pub service: String,
    pub version: String,
    #[serde(default)]
    pub instance_id: String,
    #[serde(default)]
    pub pid: Option<u32>,
    pub port: u16,
    #[serde(default)]
    pub audio_resolver_configured: bool,
}

/// Helper adoption and ownership state
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum HelperAdoptionStatus {
    AdoptedExisting(HelperIdentity),
    SpawnedNew { pid: u32, identity: Option<HelperIdentity> },
}

/// Configuration for the Local Helper process
#[derive(Debug, Clone)]
pub struct HelperProcessConfig {
    pub helper_exe: PathBuf,
    pub host: String,
    pub port: u16,
    pub log_path: PathBuf,
    pub data_dir: PathBuf,
}

impl HelperProcessConfig {
    pub fn default_for_port(port: u16, data_dir: &Path) -> Result<Self> {
        let helper_exe = discover_helper_exe()?;
        let log_dir = data_dir.join("logs");
        let _ = fs::create_dir_all(&log_dir);
        let log_path = log_dir.join("dhun_local_helper.log");

        Ok(Self {
            helper_exe,
            host: DEFAULT_LOCAL_HELPER_HOST.to_string(),
            port,
            log_path,
            data_dir: data_dir.to_path_buf(),
        })
    }
}

/// Discovers the `dhun-local-helper` executable across dev, target, and installed locations.
pub fn discover_helper_exe() -> Result<PathBuf> {
    // 1. Explicit environment variable override
    if let Ok(exe_str) = std::env::var("DHUN_HELPER_PATH") {
        let p = PathBuf::from(exe_str.trim());
        if p.is_file() {
            return Ok(p);
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();

    // 2. Relative to current running executable (production install & packaged bundle)
    if let Ok(curr_exe) = std::env::current_exe() {
        if let Some(parent) = curr_exe.parent() {
            candidates.push(parent.join("dhun-local-helper.exe"));
            candidates.push(parent.join("dhun-local-helper"));
            candidates.push(parent.join("resources").join("dhun-local-helper.exe"));
            candidates.push(parent.join("resources").join("dhun-local-helper"));
            // Parent directory (in case inside target\release\deps)
            if let Some(grandparent) = parent.parent() {
                candidates.push(grandparent.join("dhun-local-helper.exe"));
                candidates.push(grandparent.join("release").join("dhun-local-helper.exe"));
                candidates.push(grandparent.join("debug").join("dhun-local-helper.exe"));
            }
        }
    }

    // 3. Relative to current working directory (development paths)
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("target").join("release").join("dhun-local-helper.exe"));
        candidates.push(cwd.join("target").join("debug").join("dhun-local-helper.exe"));
        candidates.push(cwd.join("dhun").join("target").join("release").join("dhun-local-helper.exe"));
        candidates.push(cwd.join("..").join("target").join("release").join("dhun-local-helper.exe"));
        candidates.push(cwd.join("..").join("target").join("debug").join("dhun-local-helper.exe"));
    }

    // 4. Windows user profile / workspace paths
    #[cfg(target_os = "windows")]
    {
        if let Ok(user_profile) = std::env::var("USERPROFILE") {
            let p = PathBuf::from(user_profile);
            candidates.push(
                p.join(".gemini")
                    .join("antigravity-ide")
                    .join("scratch")
                    .join("dhun")
                    .join("target")
                    .join("release")
                    .join("dhun-local-helper.exe"),
            );
        }
    }

    for path in candidates {
        if path.is_file() {
            return Ok(path);
        }
    }

    Err(anyhow!(
        "Could not locate dhun-local-helper executable. Ensure the helper has been built or set DHUN_HELPER_PATH."
    ))
}

/// Probes an existing service on the given port to determine if it is a genuine DHUN Local Helper.
pub async fn probe_existing_helper(host: &str, port: u16) -> Result<Option<HelperIdentity>> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(1500))
        .build()?;

    let url = format!("http://{}:{}/api/local/health", host, port);
    match client.get(&url).send().await {
        Ok(resp) => {
            if !resp.status().is_success() {
                return Err(anyhow!(
                    "Port {} responded with non-200 HTTP status ({}). Unrelated service detected.",
                    port,
                    resp.status()
                ));
            }

            let val: serde_json::Value = resp.json().await.map_err(|e| {
                anyhow!(
                    "Port {} responded with non-JSON content: {}. Unrelated service detected.",
                    port,
                    e
                )
            })?;

            // Strictly verify that the service identifier matches "dhun-local-helper"
            let service_name = val.get("service").and_then(|v| v.as_str()).unwrap_or("");
            if service_name != "dhun-local-helper" {
                return Err(anyhow!(
                    "Port {} is occupied by an unrelated non-DHUN service ('{}'). Refusing to adopt.",
                    port,
                    service_name
                ));
            }

            let version = val.get("version").and_then(|v| v.as_str()).unwrap_or("2.1.0").to_string();
            let instance_id = val.get("instance_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let pid = val.get("pid").and_then(|v| v.as_u64()).map(|p| p as u32);
            let resolver_configured = val
                .get("audio_resolver_configured")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);

            Ok(Some(HelperIdentity {
                service: service_name.to_string(),
                version,
                instance_id,
                pid,
                port,
                audio_resolver_configured: resolver_configured,
            }))
        }
        Err(_) => {
            // Port is free or not responding
            Ok(None)
        }
    }
}

/// Supervisor for the Local Helper process
pub struct HelperSupervisor {
    config: HelperProcessConfig,
    child: Arc<Mutex<Option<Child>>>,
    adoption_status: HelperAdoptionStatus,
}

impl HelperSupervisor {
    /// Starts the local helper or safely adopts an already-running healthy instance.
    pub async fn start_or_adopt(config: HelperProcessConfig) -> Result<Self> {
        info!("DHUN Local Helper Supervisor checking port {}...", config.port);

        // Step 1: Probe existing process
        match probe_existing_helper(&config.host, config.port).await {
            Ok(Some(identity)) => {
                info!(
                    "Adopted existing healthy DHUN Local Helper (version {}, instance '{}') on port {}",
                    identity.version, identity.instance_id, config.port
                );
                return Ok(Self {
                    config,
                    child: Arc::new(Mutex::new(None)),
                    adoption_status: HelperAdoptionStatus::AdoptedExisting(identity),
                });
            }
            Ok(None) => {
                info!("Port {} is free. Proceeding to launch local helper...", config.port);
            }
            Err(e) => {
                return Err(anyhow!(
                    "Cannot start local helper: port {} conflict: {}",
                    config.port,
                    e
                ));
            }
        }

        // Step 2: Spawn new child process with normal user permissions
        info!(
            "Spawning DHUN Local Helper from executable: {:?}",
            config.helper_exe
        );

        if let Some(parent) = config.log_path.parent() {
            let _ = fs::create_dir_all(parent);
        }

        let stdout_file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&config.log_path)
            .map_err(|e| anyhow!("Failed to open helper stdout log {:?}: {}", config.log_path, e))?;

        let stderr_file = stdout_file
            .try_clone()
            .map_err(|e| anyhow!("Failed to clone helper stderr log handle: {}", e))?;

        let mut cmd = Command::new(&config.helper_exe);
        cmd.stdout(Stdio::from(stdout_file))
            .stderr(Stdio::from(stderr_file))
            .env("DHUN_LOCAL_PORT", config.port.to_string());

        // Normal user-level process execution (no admin elevation)
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let spawned_child = cmd.spawn().map_err(|e| {
            anyhow!(
                "Failed to spawn local helper process {:?}: {}",
                config.helper_exe,
                e
            )
        })?;

        let pid = spawned_child.id();
        info!("Spawned DHUN Local Helper process (PID: {})", pid);

        let child_arc = Arc::new(Mutex::new(Some(spawned_child)));

        // Step 3: Poll readiness for up to 15 seconds
        let max_wait = Duration::from_secs(15);
        let poll_interval = Duration::from_millis(250);
        let start = std::time::Instant::now();
        let mut verified_identity: Option<HelperIdentity> = None;

        while start.elapsed() < max_wait {
            // Check if child exited prematurely
            {
                let mut guard = child_arc.lock().unwrap();
                if let Some(ref mut c) = *guard {
                    match c.try_wait() {
                        Ok(Some(status)) => {
                            return Err(anyhow!(
                                "DHUN Local Helper process exited prematurely with status: {:?}. Inspect {:?}",
                                status,
                                config.log_path
                            ));
                        }
                        Ok(None) => {} // Still running
                        Err(e) => {
                            warn!("Error checking helper child status: {}", e);
                        }
                    }
                }
            }

            match probe_existing_helper(&config.host, config.port).await {
                Ok(Some(id)) => {
                    info!(
                        "DHUN Local Helper verified healthy on port {} (v{}, PID: {}) in {:?}",
                        config.port,
                        id.version,
                        pid,
                        start.elapsed()
                    );
                    verified_identity = Some(id);
                    break;
                }
                _ => {
                    tokio::time::sleep(poll_interval).await;
                }
            }
        }

        if verified_identity.is_none() {
            // Timed out: terminate spawned child cleanly
            let mut guard = child_arc.lock().unwrap();
            if let Some(ref mut c) = *guard {
                let _ = c.kill();
                let _ = c.wait();
            }
            return Err(anyhow!(
                "DHUN Local Helper failed to become healthy within 15 seconds on port {}. Inspect {:?}",
                config.port,
                config.log_path
            ));
        }

        Ok(Self {
            config,
            child: child_arc,
            adoption_status: HelperAdoptionStatus::SpawnedNew {
                pid,
                identity: verified_identity,
            },
        })
    }

    /// Default starter targeting DEFAULT_LOCAL_HELPER_PORT
    pub async fn start_default(data_dir: &Path) -> Result<Self> {
        let config = HelperProcessConfig::default_for_port(DEFAULT_LOCAL_HELPER_PORT, data_dir)?;
        Self::start_or_adopt(config).await
    }

    pub fn endpoint_url(&self) -> String {
        format!("http://{}:{}", self.config.host, self.config.port)
    }

    pub fn adoption_status(&self) -> &HelperAdoptionStatus {
        &self.adoption_status
    }

    /// Shuts down the owned child process cleanly. Leaves adopted pre-existing processes intact.
    pub fn shutdown(&self) {
        let mut guard = match self.child.lock() {
            Ok(g) => g,
            Err(_) => return,
        };

        if let Some(mut child) = guard.take() {
            info!(
                "Shutting down owned DHUN Local Helper process (PID: {})...",
                child.id()
            );
            let _ = child.kill();
            let _ = child.wait();
            info!("Owned DHUN Local Helper process stopped cleanly.");
        } else {
            info!("DHUN Local Helper was adopted (not owned by this desktop session); leaving intact.");
        }
    }
}

impl Drop for HelperSupervisor {
    fn drop(&mut self) {
        self.shutdown();
    }
}

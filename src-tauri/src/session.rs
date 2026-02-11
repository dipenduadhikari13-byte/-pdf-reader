use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionData {
    pub file_path: String,
    pub page: u32,
    pub zoom: f64,
    pub rotation: i32,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SessionStore {
    sessions: HashMap<String, SessionData>,
}

pub struct SessionManager {
    config_path: PathBuf,
}

impl SessionManager {
    pub fn new() -> Result<Self, Box<dyn std::error::Error>> {
        let config_dir = dirs::config_dir()
            .ok_or("Could not find config directory")?
            .join("pdf-reader");
        
        fs::create_dir_all(&config_dir)?;
        
        Ok(Self {
            config_path: config_dir.join("session.json"),
        })
    }

    pub fn save(&self, session: &SessionData) -> Result<(), Box<dyn std::error::Error>> {
        let mut store = self.load_store()?;
        store.sessions.insert(session.file_path.clone(), session.clone());
        
        // Keep only last 100 sessions to prevent unbounded growth
        if store.sessions.len() > 100 {
            let mut entries: Vec<_> = store.sessions.into_iter().collect();
            entries.sort_by(|a, b| b.1.timestamp.cmp(&a.1.timestamp));
            entries.truncate(100);
            store.sessions = entries.into_iter().collect();
        }
        
        let json = serde_json::to_string_pretty(&store)?;
        fs::write(&self.config_path, json)?;
        Ok(())
    }

    pub fn load(&self, file_path: &str) -> Result<Option<SessionData>, Box<dyn std::error::Error>> {
        let store = self.load_store()?;
        Ok(store.sessions.get(file_path).cloned())
    }

    fn load_store(&self) -> Result<SessionStore, Box<dyn std::error::Error>> {
        if self.config_path.exists() {
            let content = fs::read_to_string(&self.config_path)?;
            let store: SessionStore = serde_json::from_str(&content)?;
            Ok(store)
        } else {
            Ok(SessionStore {
                sessions: HashMap::new(),
            })
        }
    }
}

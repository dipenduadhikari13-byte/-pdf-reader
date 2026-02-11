use std::fs;
use std::io::{Read, Seek, SeekFrom};
use tauri::command;

use crate::session::{SessionData, SessionManager};
use crate::annotations::{AnnotationStore, PageAnnotations};

/// Read a chunk of a PDF file using range requests (incremental loading).
/// This avoids loading the entire file into memory.
#[command]
pub fn read_file_chunk(path: String, offset: u64, length: u64) -> Result<Vec<u8>, String> {
    let mut file = fs::File::open(&path).map_err(|e| format!("Failed to open file: {}", e))?;
    
    let metadata = file.metadata().map_err(|e| format!("Failed to get metadata: {}", e))?;
    let file_size = metadata.len();
    
    // Clamp to file bounds
    let actual_offset = offset.min(file_size);
    let actual_length = length.min(file_size.saturating_sub(actual_offset));
    
    if actual_length == 0 {
        return Ok(Vec::new());
    }
    
    file.seek(SeekFrom::Start(actual_offset))
        .map_err(|e| format!("Failed to seek: {}", e))?;
    
    let mut buffer = vec![0u8; actual_length as usize];
    file.read_exact(&mut buffer)
        .map_err(|e| format!("Failed to read: {}", e))?;
    
    Ok(buffer)
}

/// Get the file size without reading the entire file.
#[command]
pub fn get_file_size(path: String) -> Result<u64, String> {
    let metadata = fs::metadata(&path).map_err(|e| format!("Failed to get metadata: {}", e))?;
    Ok(metadata.len())
}

/// Get file path from CLI arguments (for double-click to open).
#[command]
pub fn get_file_path_from_args() -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() > 1 {
        let path = &args[1];
        if (path.ends_with(".pdf") || path.ends_with(".PDF")) && std::path::Path::new(path).exists() {
            let p = std::path::Path::new(path);
            if p.is_absolute() {
                Some(path.clone())
            } else {
                std::fs::canonicalize(p)
                    .map(|p| p.to_string_lossy().to_string())
                    .ok()
            }
        } else {
            None
        }
    } else {
        None
    }
}

/// Save session state to ~/.config/pdf-reader/session.json
#[command]
pub fn save_session(file_path: String, page: u32, zoom: f64, rotation: i32) -> Result<(), String> {
    let manager = SessionManager::new().map_err(|e| e.to_string())?;
    let session = SessionData {
        file_path,
        page,
        zoom,
        rotation,
        timestamp: chrono::Utc::now().to_rfc3339(),
    };
    manager.save(&session).map_err(|e| e.to_string())
}

/// Load session state for a given file path.
#[command]
pub fn load_session(file_path: String) -> Result<Option<SessionData>, String> {
    let manager = SessionManager::new().map_err(|e| e.to_string())?;
    manager.load(&file_path).map_err(|e| e.to_string())
}

/// Save annotations for a specific page.
#[command]
pub fn save_annotations(
    pdf_path: String,
    page_number: u32,
    annotations: PageAnnotations,
) -> Result<(), String> {
    let store = AnnotationStore::new().map_err(|e| e.to_string())?;
    store.save(&pdf_path, page_number, &annotations).map_err(|e| e.to_string())
}

/// Load annotations for a specific PDF file.
#[command]
pub fn load_annotations(pdf_path: String) -> Result<std::collections::HashMap<u32, PageAnnotations>, String> {
    let store = AnnotationStore::new().map_err(|e| e.to_string())?;
    store.load(&pdf_path).map_err(|e| e.to_string())
}

/// Open a native file picker dialog for selecting a PDF file.
#[command]
pub async fn pick_pdf_file() -> Result<Option<String>, String> {
    // Use rfd for native file dialog
    // Since we don't have rfd, we'll use a simpler Tauri approach
    // For now, we use the opener plugin or emit an event
    // The frontend will handle the file input dialog
    Ok(None)
}

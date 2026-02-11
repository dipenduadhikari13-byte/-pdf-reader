pub mod commands;
pub mod session;
pub mod annotations;

use tauri::Emitter;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::read_file_chunk,
            commands::get_file_size,
            commands::get_file_path_from_args,
            commands::save_session,
            commands::load_session,
            commands::save_annotations,
            commands::load_annotations,
            commands::pick_pdf_file,
        ])
        .setup(|app| {
            // Check if a file path was passed as CLI argument
            let args: Vec<String> = std::env::args().collect();
            if args.len() > 1 {
                let file_path = args[1].clone();
                if file_path.ends_with(".pdf") || file_path.ends_with(".PDF") {
                    let path = std::path::Path::new(&file_path);
                    if path.exists() {
                        let abs_path = if path.is_absolute() {
                            file_path
                        } else {
                            std::fs::canonicalize(path)
                                .map(|p| p.to_string_lossy().to_string())
                                .unwrap_or(file_path)
                        };
                        let main_window = app.get_webview_window("main").unwrap();
                        let _ = main_window.eval(&format!(
                            "window.__INITIAL_PDF_PATH__ = '{}';",
                            abs_path.replace('\\', "\\\\").replace('\'', "\\'")
                        ));
                        // Also emit event after frontend loads
                        let app_handle = app.handle().clone();
                        let path_clone = abs_path.clone();
                        std::thread::spawn(move || {
                            // Wait for frontend to initialize
                            std::thread::sleep(std::time::Duration::from_millis(500));
                            let _ = app_handle.emit("file-opened", path_clone);
                        });
                    }
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PenStroke {
    pub points: Vec<Point>,
    pub color: String,
    pub width: f64,
    pub opacity: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Highlight {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub color: String,
    pub opacity: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PageAnnotations {
    pub pen_strokes: Vec<PenStroke>,
    pub highlights: Vec<Highlight>,
    pub rotation: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AnnotationFile {
    pub pdf_path: String,
    pub pages: HashMap<u32, PageAnnotations>,
}

pub struct AnnotationStore {
    annotations_dir: PathBuf,
}

impl AnnotationStore {
    pub fn new() -> Result<Self, Box<dyn std::error::Error>> {
        let config_dir = dirs::config_dir()
            .ok_or("Could not find config directory")?
            .join("pdf-reader")
            .join("annotations");
        
        fs::create_dir_all(&config_dir)?;
        
        Ok(Self {
            annotations_dir: config_dir,
        })
    }

    fn get_annotation_path(&self, pdf_path: &str) -> PathBuf {
        // Create a safe filename from the PDF path using a hash
        let hash = Self::hash_path(pdf_path);
        self.annotations_dir.join(format!("{}.json", hash))
    }

    fn hash_path(path: &str) -> String {
        // Simple hash to create unique filename
        let mut hash: u64 = 5381;
        for byte in path.bytes() {
            hash = hash.wrapping_mul(33).wrapping_add(byte as u64);
        }
        format!("{:016x}", hash)
    }

    pub fn save(
        &self,
        pdf_path: &str,
        page_number: u32,
        annotations: &PageAnnotations,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let file_path = self.get_annotation_path(pdf_path);
        let mut store = self.load_file(&file_path, pdf_path)?;
        store.pages.insert(page_number, annotations.clone());
        
        let json = serde_json::to_string_pretty(&store)?;
        fs::write(&file_path, json)?;
        Ok(())
    }

    pub fn load(
        &self,
        pdf_path: &str,
    ) -> Result<HashMap<u32, PageAnnotations>, Box<dyn std::error::Error>> {
        let file_path = self.get_annotation_path(pdf_path);
        let store = self.load_file(&file_path, pdf_path)?;
        Ok(store.pages)
    }

    fn load_file(
        &self,
        file_path: &PathBuf,
        pdf_path: &str,
    ) -> Result<AnnotationFile, Box<dyn std::error::Error>> {
        if file_path.exists() {
            let content = fs::read_to_string(file_path)?;
            let store: AnnotationFile = serde_json::from_str(&content)?;
            Ok(store)
        } else {
            Ok(AnnotationFile {
                pdf_path: pdf_path.to_string(),
                pages: HashMap::new(),
            })
        }
    }
}

/**
 * SessionBridge — Tauri IPC bridge for session and annotation persistence
 *
 * Wraps Tauri invoke calls for:
 *   - Session save/load (page, zoom, rotation)
 *   - Annotation save/load
 */

export class SessionBridge {
  constructor(invoke) {
    this._invoke = invoke;
  }

  async save(filePath, page, zoom, rotation) {
    if (!this._invoke) return;
    await this._invoke('save_session', {
      filePath,
      page,
      zoom,
      rotation,
    });
  }

  async load(filePath) {
    if (!this._invoke) return null;
    return await this._invoke('load_session', { filePath });
  }

  async saveAnnotations(pdfPath, pageNumber, annotations) {
    if (!this._invoke) return;
    await this._invoke('save_annotations', {
      pdfPath,
      pageNumber,
      annotations,
    });
  }

  async loadAnnotations(pdfPath) {
    if (!this._invoke) return null;
    return await this._invoke('load_annotations', { pdfPath });
  }
}

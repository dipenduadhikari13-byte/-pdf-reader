# PDF Reader

A fast, lightweight, native Linux desktop PDF reader built with **Tauri + Rust + PDF.js**.

## Features

- **Native Linux app** — uses system WebView (WebKitGTK), no Electron
- **File association** — double-click any `.pdf` to open
- **Large file support** — handles 500MB+ scanned PDFs via chunked loading
- **Virtualized rendering** — only renders visible pages + buffer; destroys offscreen canvases
- **Smooth scrolling** — touchpad-aware (fine 2-3 line steps) + keyboard PageUp/Down
- **Pen tool** — freehand drawing with color/width selection
- **Highlight tool** — rectangular highlighting overlay
- **Rotate** — temporary view rotation + persistent per-page rotation
- **Session resume** — reopening a file returns to the last viewed page
- **Minimal memory** — lazy page-by-page rendering, canvas recycling
- **Local storage** — session in `~/.config/pdf-reader/session.json`, annotations stored separately
- **No cloud** — everything is local, no network required

## Requirements

### System Dependencies (Linux)

**Ubuntu/Debian:**
```bash
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libappindicator3-dev librsvg2-dev patchelf
```

**Fedora:**
```bash
sudo dnf install webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel
```

**Arch:**
```bash
sudo pacman -S webkit2gtk-4.1 gtk3 libappindicator-gtk3 librsvg2
```

### Build Tools

- [Rust](https://rustup.rs/) (stable)
- `curl` (for downloading PDF.js)

## Quick Start

```bash
# Clone and build
git clone <repo-url> pdf-reader
cd pdf-reader
chmod +x build.sh
./build.sh
```

The build script will:
1. Check system dependencies
2. Install Tauri CLI
3. Download PDF.js
4. Build the application

### Dev Mode

```bash
chmod +x dev.sh
./dev.sh
```

### Install

```bash
# Debian/Ubuntu (.deb)
sudo dpkg -i src-tauri/target/release/bundle/deb/*.deb

# Or run the AppImage directly
chmod +x src-tauri/target/release/bundle/appimage/*.AppImage
./src-tauri/target/release/bundle/appimage/*.AppImage
```

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| Ctrl+O | Open file |
| Ctrl+/Ctrl- | Zoom in/out |
| Ctrl+0 | Reset zoom |
| PageDown / Space | Next page |
| PageUp / Shift+Space | Previous page |
| Home / End | First / Last page |
| Arrow Up/Down | Scroll |
| P | Pen tool |
| H | Highlight tool |
| Esc | Cursor tool |

## Architecture

```
pdf-reader/
├── src-tauri/           # Rust backend
│   ├── src/
│   │   ├── main.rs      # Entry point
│   │   ├── lib.rs       # Tauri setup, CLI args
│   │   ├── commands.rs  # IPC commands (file I/O, sessions)
│   │   ├── session.rs   # Session persistence
│   │   └── annotations.rs # Annotation storage
│   ├── assets/          # Desktop files
│   └── tauri.conf.json  # Tauri configuration
├── dist/                # Web frontend
│   ├── index.html
│   ├── css/style.css
│   └── js/
│       ├── app.js           # Main bootstrap
│       ├── pdf-engine.js    # PDF.js virtual renderer
│       ├── annotations.js   # Pen & highlight overlay
│       ├── scroll.js        # Smooth scroll manager
│       ├── session.js       # Tauri IPC bridge
│       └── pdfjs/           # PDF.js library (downloaded)
├── build.sh             # Full build script
├── dev.sh               # Dev mode script
└── README.md
```

## How It Works

### Memory Management
- Pages are rendered on-demand as they enter the viewport (± 2 buffer pages)
- Off-screen pages are destroyed: canvas dimensions set to 0, contexts cleared
- Large PDFs are loaded in 64MB chunks via Rust backend
- No full-file memory copy

### Annotations
- Stored as JSON files in `~/.config/pdf-reader/annotations/`
- Keyed by a hash of the PDF file path
- Pen strokes use normalized coordinates (0-1) for zoom independence
- Never modifies the original PDF file

### Scrolling
- Touchpad gestures detected by deltaMode + deltaY magnitude
- Touchpad: dampened delta (× 0.8, max 80px) for fine control
- Mouse wheel: 15% of viewport per click
- All scroll updates use requestAnimationFrame

## License

MIT

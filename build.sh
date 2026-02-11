#!/bin/bash
# ============================================
# PDF Reader — Build & Setup Script
# ============================================
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "=========================================="
echo "  PDF Reader — Build Script"
echo "=========================================="

# ── Check prerequisites ──
check_command() {
    if ! command -v "$1" &> /dev/null; then
        echo "ERROR: $1 is not installed."
        echo "  Install with: $2"
        exit 1
    fi
}

check_command "rustc" "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
check_command "cargo" "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"

echo ""
echo "[1/4] Checking system dependencies..."

# Check for webkit2gtk (required by Tauri on Linux)
if ! pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
    echo "ERROR: webkit2gtk-4.1 is not installed."
    echo ""
    echo "  Ubuntu/Debian:"
    echo "    sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libappindicator3-dev librsvg2-dev patchelf"
    echo ""
    echo "  Fedora:"
    echo "    sudo dnf install webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel"
    echo ""
    echo "  Arch:"
    echo "    sudo pacman -S webkit2gtk-4.1 gtk3 libappindicator-gtk3 librsvg"
    echo ""
    exit 1
fi

echo "  ✓ System dependencies found"

# ── Install Tauri CLI ──
echo ""
echo "[2/4] Installing Tauri CLI..."
if ! cargo install tauri-cli --version "^2.0" 2>/dev/null; then
    echo "  Tauri CLI already installed or installation in progress..."
fi
echo "  ✓ Tauri CLI ready"

# ── Download PDF.js ──
echo ""
echo "[3/4] Setting up PDF.js..."

PDFJS_DIR="dist/js/pdfjs"
PDFJS_VERSION="4.9.155"

if [ ! -f "$PDFJS_DIR/pdf.min.mjs" ]; then
    mkdir -p "$PDFJS_DIR"
    
    echo "  Downloading PDF.js v${PDFJS_VERSION}..."
    
    PDFJS_URL="https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build"
    
    curl -sL "${PDFJS_URL}/pdf.min.mjs" -o "$PDFJS_DIR/pdf.min.mjs"
    curl -sL "${PDFJS_URL}/pdf.worker.min.mjs" -o "$PDFJS_DIR/pdf.worker.min.mjs"
    
    # Download CMap files for CJK support
    mkdir -p "$PDFJS_DIR/cmaps"
    echo "  Downloading CMap files..."
    CMAPS_URL="https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/cmaps"
    # Just get a few essential ones; full set can be added later
    for cmap in Adobe-CNS1-UCS2 Adobe-GB1-UCS2 Adobe-Japan1-UCS2 Adobe-Korea1-UCS2; do
        curl -sL "${CMAPS_URL}/${cmap}.bcmap" -o "$PDFJS_DIR/cmaps/${cmap}.bcmap" 2>/dev/null || true
    done
    
    echo "  ✓ PDF.js downloaded"
else
    echo "  ✓ PDF.js already present"
fi

# ── Build ──
echo ""
echo "[4/4] Building application..."
echo ""

cargo tauri build 2>&1

echo ""
echo "=========================================="
echo "  Build complete!"
echo ""
echo "  Packages are in: src-tauri/target/release/bundle/"
echo ""
echo "  To install the .deb package:"
echo "    sudo dpkg -i src-tauri/target/release/bundle/deb/*.deb"
echo ""
echo "  To run the AppImage directly:"
echo "    chmod +x src-tauri/target/release/bundle/appimage/*.AppImage"
echo "    ./src-tauri/target/release/bundle/appimage/*.AppImage"
echo ""
echo "  To run in dev mode:"
echo "    cargo tauri dev"
echo "=========================================="

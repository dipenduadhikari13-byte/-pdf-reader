#!/bin/bash
# Quick dev run script
set -e
cd "$(dirname "$0")"

# Ensure PDF.js is present
if [ ! -f "dist/js/pdfjs/pdf.min.mjs" ]; then
    echo "PDF.js not found. Running build script first..."
    bash build.sh
    exit 0
fi

# Run in dev mode (auto-reload)
cargo tauri dev

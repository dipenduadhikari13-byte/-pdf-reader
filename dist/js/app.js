/**
 * PDF Reader — Main Application Module
 * 
 * Architecture:
 *   app.js         — bootstrap, Tauri bridge, event wiring
 *   pdf-engine.js  — PDF.js wrapper, virtual rendering
 *   annotations.js — pen & highlight overlay
 *   scroll.js      — smooth / touchpad scrolling
 *   session.js     — persist & resume state
 */

import { PDFEngine } from './pdf-engine.js';
import { AnnotationManager } from './annotations.js';
import { ScrollManager } from './scroll.js';
import { SessionBridge } from './session.js';

// ── Tauri invoke helper ──
let invoke;
let listen;

async function initTauri() {
  try {
    const tauriCore = window.__TAURI__;
    if (tauriCore) {
      invoke = tauriCore.core.invoke;
      listen = tauriCore.event.listen;
      return true;
    }
  } catch (e) {
    console.warn('Not running in Tauri context');
  }
  return false;
}

// ── DOM References ──
const $ = (sel) => document.querySelector(sel);
const dom = {};

function cacheDom() {
  dom.toolbar = $('#toolbar');
  dom.btnOpen = $('#btn-open');
  dom.btnWelcomeOpen = $('#btn-welcome-open');
  dom.btnPrev = $('#btn-prev');
  dom.btnNext = $('#btn-next');
  dom.pageInput = $('#page-input');
  dom.pageCount = $('#page-count');
  dom.btnZoomIn = $('#btn-zoom-in');
  dom.btnZoomOut = $('#btn-zoom-out');
  dom.btnFitWidth = $('#btn-fit-width');
  dom.zoomLevel = $('#zoom-level');
  dom.btnRotateView = $('#btn-rotate-view');
  dom.btnRotatePage = $('#btn-rotate-page');
  dom.btnCursor = $('#btn-cursor');
  dom.btnPen = $('#btn-pen');
  dom.btnHighlight = $('#btn-highlight');
  dom.penColor = $('#pen-color');
  dom.highlightColor = $('#highlight-color');
  dom.penWidth = $('#pen-width');
  dom.fileName = $('#file-name');
  dom.viewerContainer = $('#viewer-container');
  dom.pdfViewport = $('#pdf-viewport');
  dom.pagesContainer = $('#pages-container');
  dom.loadingOverlay = $('#loading-overlay');
  dom.loadingText = $('#loading-text');
  dom.dropZone = $('#drop-zone');
  dom.welcomeScreen = $('#welcome-screen');
  dom.fileInput = $('#file-input');
}

// ── Application State ──
const state = {
  currentFile: null,
  currentPage: 1,
  totalPages: 0,
  zoom: 1.0,
  viewRotation: 0,     // temporary rotation (view only)
  activeTool: 'cursor', // 'cursor' | 'pen' | 'highlight'
  isTauri: false,
};

// ── Module instances ──
let engine = null;
let annotations = null;
let scroller = null;
let session = null;

// ── Initialize ──
async function init() {
  cacheDom();
  state.isTauri = await initTauri();
  session = new SessionBridge(invoke);
  bindEvents();

  // Check for CLI-passed file
  if (state.isTauri) {
    try {
      const cliPath = await invoke('get_file_path_from_args');
      if (cliPath) {
        await openPdfFromPath(cliPath);
        return;
      }
    } catch (e) {
      console.warn('No CLI file:', e);
    }

    // Listen for file-opened event from Tauri backend
    if (listen) {
      await listen('file-opened', (event) => {
        if (event.payload) {
          openPdfFromPath(event.payload);
        }
      });
    }
  }

  // Check for initial path set by backend
  if (window.__INITIAL_PDF_PATH__) {
    await openPdfFromPath(window.__INITIAL_PDF_PATH__);
  }
}

// ── Open PDF from filesystem path (Tauri) ──
async function openPdfFromPath(filePath) {
  showLoading('Loading PDF...');
  hideWelcome();

  try {
    // Read file via Tauri for large file support
    const fileSize = await invoke('get_file_size', { path: filePath });
    
    // For files under 100MB, load all at once
    // For larger files, PDF.js will handle range-like loading via our transport
    let data;
    const CHUNK_SIZE = 64 * 1024 * 1024; // 64MB chunks
    
    if (fileSize <= CHUNK_SIZE) {
      data = await invoke('read_file_chunk', {
        path: filePath,
        offset: 0,
        length: fileSize,
      });
      data = new Uint8Array(data);
    } else {
      // For very large files, read in chunks and assemble
      const chunks = [];
      let offset = 0;
      while (offset < fileSize) {
        const len = Math.min(CHUNK_SIZE, fileSize - offset);
        updateLoading(`Loading PDF... ${Math.round((offset / fileSize) * 100)}%`);
        const chunk = await invoke('read_file_chunk', {
          path: filePath,
          offset: offset,
          length: len,
        });
        chunks.push(new Uint8Array(chunk));
        offset += len;
      }
      // Combine chunks
      const totalLen = chunks.reduce((s, c) => s + c.length, 0);
      data = new Uint8Array(totalLen);
      let pos = 0;
      for (const chunk of chunks) {
        data.set(chunk, pos);
        pos += chunk.length;
      }
    }

    state.currentFile = filePath;
    dom.fileName.textContent = filePath.split('/').pop();
    await loadPdfData(data, filePath);
    hideLoading();
  } catch (err) {
    hideLoading();
    console.error('Failed to open PDF:', err);
    alert('Failed to open PDF: ' + err);
  }
}

// ── Open PDF from File input (browser-style fallback) ──
async function openPdfFromFile(file) {
  showLoading('Loading PDF...');
  hideWelcome();

  try {
    const buffer = await file.arrayBuffer();
    const data = new Uint8Array(buffer);
    state.currentFile = file.name;
    dom.fileName.textContent = file.name;
    await loadPdfData(data, file.name);
    hideLoading();
  } catch (err) {
    hideLoading();
    console.error('Failed to open PDF:', err);
    alert('Failed to open PDF: ' + err);
  }
}

// ── Load PDF data into the engine ──
async function loadPdfData(data, filePath) {
  // Destroy previous engine
  if (engine) {
    engine.destroy();
  }

  engine = new PDFEngine(dom.pagesContainer, dom.pdfViewport);
  annotations = new AnnotationManager(engine, {
    getPenColor: () => dom.penColor.value,
    getPenWidth: () => parseFloat(dom.penWidth.value),
    getHighlightColor: () => dom.highlightColor.value,
    getActiveTool: () => state.activeTool,
  });

  await engine.load(data);
  state.totalPages = engine.totalPages;
  dom.pageCount.textContent = state.totalPages;
  dom.pageInput.max = state.totalPages;

  // Load session if available
  let startPage = 1;
  let startZoom = 1.0;
  let startRotation = 0;
  
  if (state.isTauri && filePath) {
    try {
      const sess = await session.load(filePath);
      if (sess) {
        startPage = Math.min(sess.page, state.totalPages);
        startZoom = sess.zoom || 1.0;
        startRotation = sess.rotation || 0;
      }
    } catch (e) {
      console.warn('Failed to load session:', e);
    }
  }

  // Load annotations
  if (state.isTauri && filePath) {
    try {
      const annots = await session.loadAnnotations(filePath);
      if (annots) {
        annotations.setAllAnnotations(annots);
      }
    } catch (e) {
      console.warn('Failed to load annotations:', e);
    }
  }

  state.zoom = startZoom;
  state.viewRotation = startRotation;
  updateZoomDisplay();

  // Init scroller
  if (scroller) scroller.destroy();
  scroller = new ScrollManager(dom.pdfViewport, engine, (pageNum) => {
    state.currentPage = pageNum;
    dom.pageInput.value = pageNum;
  });

  // Render with initial state
  engine.setZoom(state.zoom);
  engine.setRotation(state.viewRotation);
  await engine.renderVisiblePages();

  // Scroll to saved page
  if (startPage > 1) {
    engine.scrollToPage(startPage);
    state.currentPage = startPage;
    dom.pageInput.value = startPage;
  }
}

// ── Event Binding ──
function bindEvents() {
  // Open buttons
  dom.btnOpen.addEventListener('click', () => dom.fileInput.click());
  dom.btnWelcomeOpen.addEventListener('click', () => dom.fileInput.click());

  dom.fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) openPdfFromFile(file);
    e.target.value = ''; // reset so same file can be re-opened
  });

  // Navigation
  dom.btnPrev.addEventListener('click', () => goToPage(state.currentPage - 1));
  dom.btnNext.addEventListener('click', () => goToPage(state.currentPage + 1));
  dom.pageInput.addEventListener('change', () => {
    const page = parseInt(dom.pageInput.value, 10);
    if (page >= 1 && page <= state.totalPages) {
      goToPage(page);
    } else {
      dom.pageInput.value = state.currentPage;
    }
  });
  dom.pageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') dom.pageInput.blur();
  });

  // Zoom
  dom.btnZoomIn.addEventListener('click', () => setZoom(state.zoom + 0.15));
  dom.btnZoomOut.addEventListener('click', () => setZoom(state.zoom - 0.15));
  dom.btnFitWidth.addEventListener('click', fitWidth);

  // Rotation
  dom.btnRotateView.addEventListener('click', () => {
    state.viewRotation = (state.viewRotation + 90) % 360;
    if (engine) {
      engine.setRotation(state.viewRotation);
      engine.rerenderVisible();
    }
  });

  dom.btnRotatePage.addEventListener('click', async () => {
    if (!engine || !annotations) return;
    const pageNum = state.currentPage;
    annotations.rotatePage(pageNum, 90);
    if (state.isTauri && state.currentFile) {
      const pageAnnots = annotations.getPageAnnotations(pageNum);
      await session.saveAnnotations(state.currentFile, pageNum, pageAnnots);
    }
    engine.rerenderVisible();
  });

  // Tool buttons
  dom.btnCursor.addEventListener('click', () => setTool('cursor'));
  dom.btnPen.addEventListener('click', () => setTool('pen'));
  dom.btnHighlight.addEventListener('click', () => setTool('highlight'));

  // Keyboard shortcuts
  document.addEventListener('keydown', handleKeyboard);

  // Drag and drop
  document.addEventListener('dragover', (e) => {
    e.preventDefault();
    dom.dropZone.classList.remove('hidden');
  });
  document.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) {
      dom.dropZone.classList.add('hidden');
    }
  });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    dom.dropZone.classList.add('hidden');
    const file = e.dataTransfer?.files[0];
    if (file && (file.name.endsWith('.pdf') || file.name.endsWith('.PDF'))) {
      openPdfFromFile(file);
    }
  });

  // Save session on page visibility change / before unload
  document.addEventListener('visibilitychange', saveCurrentSession);
  window.addEventListener('beforeunload', saveCurrentSession);

  // Ctrl+scroll zoom
  dom.pdfViewport?.addEventListener('wheel', (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoom(state.zoom + delta);
    }
  }, { passive: false });
}

// ── Navigation ──
function goToPage(page) {
  if (!engine) return;
  page = Math.max(1, Math.min(page, state.totalPages));
  state.currentPage = page;
  dom.pageInput.value = page;
  engine.scrollToPage(page);
}

// ── Zoom ──
function setZoom(newZoom) {
  if (!engine) return;
  newZoom = Math.max(0.25, Math.min(5.0, newZoom));
  state.zoom = Math.round(newZoom * 100) / 100;
  updateZoomDisplay();
  engine.setZoom(state.zoom);
  engine.rerenderVisible();
}

function fitWidth() {
  if (!engine) return;
  const vpWidth = dom.pdfViewport.clientWidth - 40; // padding
  const pageWidth = engine.getBasePageWidth(state.currentPage);
  if (pageWidth > 0) {
    setZoom(vpWidth / pageWidth);
  }
}

function updateZoomDisplay() {
  dom.zoomLevel.textContent = Math.round(state.zoom * 100) + '%';
}

// ── Tool Selection ──
function setTool(tool) {
  state.activeTool = tool;
  dom.btnCursor.classList.toggle('active', tool === 'cursor');
  dom.btnPen.classList.toggle('active', tool === 'pen');
  dom.btnHighlight.classList.toggle('active', tool === 'highlight');
  
  if (annotations) {
    annotations.setTool(tool);
  }
}

// ── Keyboard Shortcuts ──
function handleKeyboard(e) {
  // Don't intercept when typing in input
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

  const ctrl = e.ctrlKey || e.metaKey;

  if (ctrl && e.key === 'o') {
    e.preventDefault();
    dom.fileInput.click();
  } else if (e.key === 'Escape') {
    setTool('cursor');
  } else if (e.key === 'p' || e.key === 'P') {
    if (!ctrl) setTool('pen');
  } else if (e.key === 'h' || e.key === 'H') {
    if (!ctrl) setTool('highlight');
  } else if (ctrl && (e.key === '=' || e.key === '+')) {
    e.preventDefault();
    setZoom(state.zoom + 0.15);
  } else if (ctrl && e.key === '-') {
    e.preventDefault();
    setZoom(state.zoom - 0.15);
  } else if (ctrl && e.key === '0') {
    e.preventDefault();
    setZoom(1.0);
  } else if (e.key === 'PageDown') {
    e.preventDefault();
    goToPage(state.currentPage + 1);
  } else if (e.key === 'PageUp') {
    e.preventDefault();
    goToPage(state.currentPage - 1);
  } else if (e.key === 'Home') {
    e.preventDefault();
    goToPage(1);
  } else if (e.key === 'End') {
    e.preventDefault();
    goToPage(state.totalPages);
  }
}

// ── Session Persistence ──
async function saveCurrentSession() {
  if (!state.isTauri || !state.currentFile || !engine) return;
  try {
    await session.save(state.currentFile, state.currentPage, state.zoom, state.viewRotation);
    // Save annotations for all dirty pages
    if (annotations) {
      const dirtyPages = annotations.getDirtyPages();
      for (const pageNum of dirtyPages) {
        const pageAnnots = annotations.getPageAnnotations(pageNum);
        await session.saveAnnotations(state.currentFile, pageNum, pageAnnots);
      }
      annotations.clearDirty();
    }
  } catch (e) {
    console.warn('Failed to save session:', e);
  }
}

// ── UI Helpers ──
function showLoading(text) {
  dom.loadingText.textContent = text || 'Loading...';
  dom.loadingOverlay.classList.remove('hidden');
}

function updateLoading(text) {
  dom.loadingText.textContent = text;
}

function hideLoading() {
  dom.loadingOverlay.classList.add('hidden');
}

function hideWelcome() {
  dom.welcomeScreen.classList.add('hidden');
}

// ── Bootstrap ──
document.addEventListener('DOMContentLoaded', init);

/**
 * PDFEngine — Virtual renderer using PDF.js
 * 
 * Only renders pages that are currently visible (± 1 buffer page).
 * Off-screen canvases are destroyed to keep memory footprint minimal.
 * Supports zoom, rotation, and lazy page-by-page loading.
 */

// PDF.js is loaded as a global script (sets globalThis.pdfjsLib)
function getPdfjsLib() {
  return globalThis.pdfjsLib || window.pdfjsLib || window['pdfjs-dist/build/pdf'];
}

export class PDFEngine {
  constructor(container, viewport) {
    this.container = container;     // #pages-container
    this.viewport = viewport;       // #pdf-viewport (scroll container)
    this.pdfDoc = null;
    this.totalPages = 0;
    this.zoom = 1.0;
    this.rotation = 0;
    this.pageInfos = [];            // { width, height, element, canvas, rendered, renderTask }
    this.renderedPages = new Set();
    this.renderQueue = new Set();
    this.isRendering = false;
    this._scrollRAF = null;
    this._resizeObserver = null;
    this._onScroll = this._onScroll.bind(this);
    this._bufferPages = 2;          // render this many pages above/below visible
  }

  /**
   * Load PDF from Uint8Array data.
   */
  async load(data) {
    // Configure PDF.js worker
    const pdfjsLib = getPdfjsLib();
    if (!pdfjsLib) {
      throw new Error('PDF.js library not loaded');
    }
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/pdfjs/pdf.worker.min.mjs';

    const loadingTask = pdfjsLib.getDocument({
      data: data,
      cMapUrl: 'js/pdfjs/cmaps/',
      cMapPacked: true,
      enableXfa: true,
      disableAutoFetch: true,
      disableStream: false,
    });

    this.pdfDoc = await loadingTask.promise;
    this.totalPages = this.pdfDoc.numPages;
    this.pageInfos = [];

    // Get page dimensions for all pages (metadata only, no rendering)
    for (let i = 1; i <= this.totalPages; i++) {
      const page = await this.pdfDoc.getPage(i);
      const vp = page.getViewport({ scale: 1.0, rotation: 0 });
      this.pageInfos.push({
        pageNum: i,
        baseWidth: vp.width,
        baseHeight: vp.height,
        element: null,
        canvas: null,
        annotCanvas: null,
        rendered: false,
        renderTask: null,
      });
    }

    this._buildPlaceholders();
    this._attachScrollListener();
  }

  /**
   * Build placeholder divs for all pages to enable accurate scrollbar sizing.
   */
  _buildPlaceholders() {
    this.container.innerHTML = '';

    for (let i = 0; i < this.pageInfos.length; i++) {
      const info = this.pageInfos[i];
      const { width, height } = this._getScaledSize(i);

      const wrapper = document.createElement('div');
      wrapper.className = 'page-placeholder';
      wrapper.style.width = width + 'px';
      wrapper.style.height = height + 'px';
      wrapper.dataset.pageIndex = i;
      wrapper.dataset.pageNum = i + 1;
      wrapper.textContent = `Page ${i + 1}`;

      this.container.appendChild(wrapper);
      info.element = wrapper;
      info.rendered = false;
      info.canvas = null;
      info.annotCanvas = null;
    }
  }

  /**
   * Get scaled page dimensions accounting for zoom and rotation.
   */
  _getScaledSize(index) {
    const info = this.pageInfos[index];
    const rotation = (this.rotation + (info.persistentRotation || 0)) % 360;
    const isRotated = rotation === 90 || rotation === 270;
    const w = isRotated ? info.baseHeight : info.baseWidth;
    const h = isRotated ? info.baseWidth : info.baseHeight;
    return {
      width: Math.floor(w * this.zoom),
      height: Math.floor(h * this.zoom),
    };
  }

  /**
   * Get base page width (unscaled).
   */
  getBasePageWidth(pageNum) {
    const idx = pageNum - 1;
    if (idx < 0 || idx >= this.pageInfos.length) return 612;
    const info = this.pageInfos[idx];
    const rotation = (this.rotation + (info.persistentRotation || 0)) % 360;
    return (rotation === 90 || rotation === 270) ? info.baseHeight : info.baseWidth;
  }

  /**
   * Render (or re-render) a specific page.
   */
  async _renderPage(index) {
    if (index < 0 || index >= this.pageInfos.length) return;
    const info = this.pageInfos[index];

    // Cancel any pending render
    if (info.renderTask) {
      info.renderTask.cancel();
      info.renderTask = null;
    }

    const { width, height } = this._getScaledSize(index);
    const rotation = (this.rotation + (info.persistentRotation || 0)) % 360;

    // Create page wrapper
    const wrapper = document.createElement('div');
    wrapper.className = 'page-wrapper';
    wrapper.style.width = width + 'px';
    wrapper.style.height = height + 'px';
    wrapper.dataset.pageIndex = index;
    wrapper.dataset.pageNum = index + 1;

    // Create render canvas
    const canvas = document.createElement('canvas');
    canvas.className = 'page-canvas';
    canvas.width = width * (window.devicePixelRatio || 1);
    canvas.height = height * (window.devicePixelRatio || 1);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';

    // Create annotation overlay canvas
    const annotCanvas = document.createElement('canvas');
    annotCanvas.className = 'annotation-canvas';
    annotCanvas.width = width * (window.devicePixelRatio || 1);
    annotCanvas.height = height * (window.devicePixelRatio || 1);
    annotCanvas.style.width = width + 'px';
    annotCanvas.style.height = height + 'px';
    annotCanvas.dataset.pageNum = index + 1;

    wrapper.appendChild(canvas);
    wrapper.appendChild(annotCanvas);

    // Replace placeholder with rendered wrapper
    const oldElement = info.element;
    if (oldElement && oldElement.parentNode) {
      oldElement.parentNode.replaceChild(wrapper, oldElement);
    }

    info.element = wrapper;
    info.canvas = canvas;
    info.annotCanvas = annotCanvas;

    // Render PDF page
    try {
      const page = await this.pdfDoc.getPage(index + 1);
      const vp = page.getViewport({
        scale: this.zoom * (window.devicePixelRatio || 1),
        rotation: rotation,
      });

      const ctx = canvas.getContext('2d');
      const renderTask = page.render({
        canvasContext: ctx,
        viewport: vp,
      });

      info.renderTask = renderTask;
      await renderTask.promise;
      info.renderTask = null;
      info.rendered = true;
      this.renderedPages.add(index);

      // Notify annotation layer to redraw
      if (this.onPageRendered) {
        this.onPageRendered(index + 1, annotCanvas);
      }
    } catch (err) {
      if (err.name !== 'RenderingCancelled') {
        console.error(`Failed to render page ${index + 1}:`, err);
      }
    }
  }

  /**
   * Destroy a rendered page, returning it to placeholder state.
   */
  _destroyPage(index) {
    if (index < 0 || index >= this.pageInfos.length) return;
    const info = this.pageInfos[index];
    if (!info.rendered) return;

    // Cancel pending render
    if (info.renderTask) {
      info.renderTask.cancel();
      info.renderTask = null;
    }

    const { width, height } = this._getScaledSize(index);

    // Create placeholder
    const placeholder = document.createElement('div');
    placeholder.className = 'page-placeholder';
    placeholder.style.width = width + 'px';
    placeholder.style.height = height + 'px';
    placeholder.dataset.pageIndex = index;
    placeholder.dataset.pageNum = index + 1;

    // Replace rendered element
    const oldElement = info.element;
    if (oldElement && oldElement.parentNode) {
      oldElement.parentNode.replaceChild(placeholder, oldElement);
    }

    // Explicitly clear canvas to free GPU memory
    if (info.canvas) {
      const ctx = info.canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, info.canvas.width, info.canvas.height);
      info.canvas.width = 0;
      info.canvas.height = 0;
    }
    if (info.annotCanvas) {
      const ctx = info.annotCanvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, info.annotCanvas.width, info.annotCanvas.height);
      info.annotCanvas.width = 0;
      info.annotCanvas.height = 0;
    }

    info.element = placeholder;
    info.canvas = null;
    info.annotCanvas = null;
    info.rendered = false;
    this.renderedPages.delete(index);
  }

  /**
   * Determine which pages are visible and render them.
   */
  async renderVisiblePages() {
    if (!this.pdfDoc) return;

    const visibleRange = this._getVisiblePageRange();
    const renderStart = Math.max(0, visibleRange.first - this._bufferPages);
    const renderEnd = Math.min(this.totalPages - 1, visibleRange.last + this._bufferPages);

    // Destroy pages outside the buffer zone
    for (const idx of this.renderedPages) {
      if (idx < renderStart || idx > renderEnd) {
        this._destroyPage(idx);
      }
    }

    // Render pages in the visible + buffer range
    const toRender = [];
    for (let i = renderStart; i <= renderEnd; i++) {
      if (!this.pageInfos[i].rendered) {
        toRender.push(i);
      }
    }

    // Prioritize currently visible pages
    toRender.sort((a, b) => {
      const aVisible = a >= visibleRange.first && a <= visibleRange.last;
      const bVisible = b >= visibleRange.first && b <= visibleRange.last;
      if (aVisible && !bVisible) return -1;
      if (!aVisible && bVisible) return 1;
      return a - b;
    });

    for (const idx of toRender) {
      await this._renderPage(idx);
    }
  }

  /**
   * Get the range of visible page indices.
   */
  _getVisiblePageRange() {
    const scrollTop = this.viewport.scrollTop;
    const scrollBottom = scrollTop + this.viewport.clientHeight;

    let first = 0;
    let last = 0;
    let cumulativeTop = 12; // initial padding

    for (let i = 0; i < this.pageInfos.length; i++) {
      const { height } = this._getScaledSize(i);
      const pageTop = cumulativeTop;
      const pageBottom = cumulativeTop + height + 12; // margin

      if (pageBottom >= scrollTop && pageTop <= scrollBottom) {
        if (first === 0 && i > 0) first = i;
        else if (i === 0) first = 0;
        last = i;
      }

      cumulativeTop = pageBottom;
    }

    return { first, last };
  }

  /**
   * Get the page number that is most visible.
   */
  getCurrentPage() {
    const scrollTop = this.viewport.scrollTop;
    const viewportCenter = scrollTop + this.viewport.clientHeight / 2;
    let cumulativeTop = 12;

    for (let i = 0; i < this.pageInfos.length; i++) {
      const { height } = this._getScaledSize(i);
      const pageTop = cumulativeTop;
      const pageBottom = cumulativeTop + height + 12;

      if (viewportCenter >= pageTop && viewportCenter <= pageBottom) {
        return i + 1;
      }

      cumulativeTop = pageBottom;
    }

    return 1;
  }

  /**
   * Scroll to a specific page.
   */
  scrollToPage(pageNum) {
    const index = pageNum - 1;
    if (index < 0 || index >= this.pageInfos.length) return;

    let top = 12;
    for (let i = 0; i < index; i++) {
      const { height } = this._getScaledSize(i);
      top += height + 12;
    }

    this.viewport.scrollTo({
      top: top,
      behavior: 'auto',
    });

    // Force render after scroll
    requestAnimationFrame(() => this.renderVisiblePages());
  }

  /**
   * Set zoom level and update all page sizes.
   */
  setZoom(zoom) {
    this.zoom = zoom;
    this._updateAllSizes();
  }

  /**
   * Set view rotation.
   */
  setRotation(rotation) {
    this.rotation = rotation;
    this._updateAllSizes();
  }

  /**
   * Update all page element sizes after zoom/rotation change.
   */
  _updateAllSizes() {
    for (let i = 0; i < this.pageInfos.length; i++) {
      const info = this.pageInfos[i];
      const { width, height } = this._getScaledSize(i);

      if (info.element) {
        info.element.style.width = width + 'px';
        info.element.style.height = height + 'px';
      }
    }
  }

  /**
   * Re-render currently visible pages (called after zoom/rotation changes).
   */
  rerenderVisible() {
    // Destroy all rendered pages first
    for (const idx of [...this.renderedPages]) {
      this._destroyPage(idx);
    }
    // Then render visible ones
    this._updateAllSizes();
    this.renderVisiblePages();
  }

  /**
   * Attach scroll event listener.
   */
  _attachScrollListener() {
    this.viewport.addEventListener('scroll', this._onScroll, { passive: true });
  }

  _onScroll() {
    if (this._scrollRAF) return;
    this._scrollRAF = requestAnimationFrame(() => {
      this._scrollRAF = null;
      this.renderVisiblePages();
    });
  }

  /**
   * Get annotation canvas for a specific page.
   */
  getAnnotationCanvas(pageNum) {
    const idx = pageNum - 1;
    if (idx < 0 || idx >= this.pageInfos.length) return null;
    return this.pageInfos[idx].annotCanvas;
  }

  /**
   * Set persistent rotation for a specific page.
   */
  setPageRotation(pageNum, rotation) {
    const idx = pageNum - 1;
    if (idx < 0 || idx >= this.pageInfos.length) return;
    this.pageInfos[idx].persistentRotation = rotation;
  }

  /**
   * Get persistent rotation for a specific page.
   */
  getPageRotation(pageNum) {
    const idx = pageNum - 1;
    if (idx < 0 || idx >= this.pageInfos.length) return 0;
    return this.pageInfos[idx].persistentRotation || 0;
  }

  /**
   * Destroy engine and free all resources.
   */
  destroy() {
    this.viewport.removeEventListener('scroll', this._onScroll);
    if (this._scrollRAF) {
      cancelAnimationFrame(this._scrollRAF);
      this._scrollRAF = null;
    }

    // Cancel all pending renders
    for (const info of this.pageInfos) {
      if (info.renderTask) {
        info.renderTask.cancel();
      }
    }

    // Clear all canvases
    for (const idx of [...this.renderedPages]) {
      this._destroyPage(idx);
    }

    this.container.innerHTML = '';

    if (this.pdfDoc) {
      this.pdfDoc.destroy();
      this.pdfDoc = null;
    }

    this.pageInfos = [];
    this.renderedPages.clear();
  }
}

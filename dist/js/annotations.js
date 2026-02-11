/**
 * AnnotationManager — Pen & Highlight overlay
 *
 * Uses an HTML5 Canvas overlay on top of each rendered page.
 * Strokes are stored per-page and re-drawn when page is re-rendered.
 * No modification to the underlying PDF.
 */

export class AnnotationManager {
  constructor(engine, opts) {
    this.engine = engine;
    this.opts = opts; // { getPenColor, getPenWidth, getHighlightColor, getActiveTool }

    // Per-page annotations: Map<pageNum, { penStrokes: [], highlights: [], rotation: null }>
    this.pageAnnotations = new Map();
    this.dirtyPages = new Set();

    // Current drawing state
    this._drawing = false;
    this._currentStroke = null;
    this._currentHighlight = null;
    this._activeCanvas = null;
    this._activePage = null;

    // Bind handlers
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);

    // Listen for page render events to set up canvases
    engine.onPageRendered = (pageNum, annotCanvas) => {
      this._setupCanvas(pageNum, annotCanvas);
      this._redrawPage(pageNum, annotCanvas);
    };
  }

  /**
   * Set the active tool.
   */
  setTool(tool) {
    // Enable/disable pointer events on annotation canvases
    const canvases = document.querySelectorAll('.annotation-canvas');
    canvases.forEach((c) => {
      if (tool === 'cursor') {
        c.classList.remove('active');
      } else {
        c.classList.add('active');
      }
    });
  }

  /**
   * Setup event listeners on an annotation canvas.
   */
  _setupCanvas(pageNum, canvas) {
    if (!canvas) return;

    const tool = this.opts.getActiveTool();
    if (tool !== 'cursor') {
      canvas.classList.add('active');
    }

    // Remove old listeners if any
    canvas.removeEventListener('pointerdown', this._onPointerDown);
    canvas.removeEventListener('pointermove', this._onPointerMove);
    canvas.removeEventListener('pointerup', this._onPointerUp);
    canvas.removeEventListener('pointerleave', this._onPointerUp);

    // Add listeners
    canvas.addEventListener('pointerdown', this._onPointerDown);
    canvas.addEventListener('pointermove', this._onPointerMove);
    canvas.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('pointerleave', this._onPointerUp);
  }

  _onPointerDown(e) {
    const tool = this.opts.getActiveTool();
    if (tool === 'cursor') return;

    const canvas = e.currentTarget;
    const pageNum = parseInt(canvas.dataset.pageNum, 10);
    if (!pageNum) return;

    this._drawing = true;
    this._activeCanvas = canvas;
    this._activePage = pageNum;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;

    if (tool === 'pen') {
      this._currentStroke = {
        points: [{ x, y }],
        color: this.opts.getPenColor(),
        width: this.opts.getPenWidth(),
        opacity: 1.0,
      };
    } else if (tool === 'highlight') {
      this._currentHighlight = {
        x,
        y,
        width: 0,
        height: 0,
        color: this.opts.getHighlightColor(),
        opacity: 0.35,
      };
    }

    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  _onPointerMove(e) {
    if (!this._drawing) return;

    const canvas = this._activeCanvas;
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    const tool = this.opts.getActiveTool();

    if (tool === 'pen' && this._currentStroke) {
      this._currentStroke.points.push({ x, y });
      this._redrawPage(this._activePage, canvas, this._currentStroke);
    } else if (tool === 'highlight' && this._currentHighlight) {
      this._currentHighlight.width = x - this._currentHighlight.x;
      this._currentHighlight.height = y - this._currentHighlight.y;
      this._redrawPage(this._activePage, canvas, null, this._currentHighlight);
    }
  }

  _onPointerUp(e) {
    if (!this._drawing) return;
    this._drawing = false;

    const pageNum = this._activePage;
    const tool = this.opts.getActiveTool();

    if (!this.pageAnnotations.has(pageNum)) {
      this.pageAnnotations.set(pageNum, {
        pen_strokes: [],
        highlights: [],
        rotation: null,
      });
    }

    const annotations = this.pageAnnotations.get(pageNum);

    if (tool === 'pen' && this._currentStroke) {
      if (this._currentStroke.points.length > 1) {
        annotations.pen_strokes.push(this._currentStroke);
        this.dirtyPages.add(pageNum);
      }
      this._currentStroke = null;
    } else if (tool === 'highlight' && this._currentHighlight) {
      if (Math.abs(this._currentHighlight.width) > 0.001 &&
          Math.abs(this._currentHighlight.height) > 0.001) {
        // Normalize negative dimensions
        if (this._currentHighlight.width < 0) {
          this._currentHighlight.x += this._currentHighlight.width;
          this._currentHighlight.width = Math.abs(this._currentHighlight.width);
        }
        if (this._currentHighlight.height < 0) {
          this._currentHighlight.y += this._currentHighlight.height;
          this._currentHighlight.height = Math.abs(this._currentHighlight.height);
        }
        annotations.highlights.push(this._currentHighlight);
        this.dirtyPages.add(pageNum);
      }
      this._currentHighlight = null;
    }

    // Final redraw
    if (this._activeCanvas) {
      this._redrawPage(pageNum, this._activeCanvas);
    }

    this._activeCanvas = null;
    this._activePage = null;
  }

  /**
   * Redraw all annotations on a page's canvas.
   * Optionally include a "live" stroke/highlight being drawn.
   */
  _redrawPage(pageNum, canvas, liveStroke, liveHighlight) {
    if (!canvas || canvas.width === 0) return;

    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const dpr = window.devicePixelRatio || 1;

    ctx.clearRect(0, 0, w, h);

    const annotations = this.pageAnnotations.get(pageNum);
    if (annotations) {
      // Draw highlights first (behind strokes)
      for (const hl of annotations.highlights) {
        this._drawHighlight(ctx, hl, w, h);
      }

      // Draw pen strokes
      for (const stroke of annotations.pen_strokes) {
        this._drawStroke(ctx, stroke, w, h);
      }
    }

    // Draw live annotations
    if (liveHighlight) {
      this._drawHighlight(ctx, liveHighlight, w, h);
    }
    if (liveStroke) {
      this._drawStroke(ctx, liveStroke, w, h);
    }
  }

  _drawStroke(ctx, stroke, canvasW, canvasH) {
    if (stroke.points.length < 2) return;

    ctx.save();
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width * (window.devicePixelRatio || 1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = stroke.opacity;

    ctx.beginPath();
    const p0 = stroke.points[0];
    ctx.moveTo(p0.x * canvasW, p0.y * canvasH);

    for (let i = 1; i < stroke.points.length; i++) {
      const p = stroke.points[i];
      ctx.lineTo(p.x * canvasW, p.y * canvasH);
    }

    ctx.stroke();
    ctx.restore();
  }

  _drawHighlight(ctx, hl, canvasW, canvasH) {
    ctx.save();
    ctx.fillStyle = hl.color;
    ctx.globalAlpha = hl.opacity;
    ctx.fillRect(
      hl.x * canvasW,
      hl.y * canvasH,
      hl.width * canvasW,
      hl.height * canvasH
    );
    ctx.restore();
  }

  /**
   * Rotate a page persistently.
   */
  rotatePage(pageNum, degrees) {
    if (!this.pageAnnotations.has(pageNum)) {
      this.pageAnnotations.set(pageNum, {
        pen_strokes: [],
        highlights: [],
        rotation: 0,
      });
    }
    const annot = this.pageAnnotations.get(pageNum);
    annot.rotation = ((annot.rotation || 0) + degrees) % 360;
    this.engine.setPageRotation(pageNum, annot.rotation);
    this.dirtyPages.add(pageNum);
  }

  /**
   * Get annotations for a specific page.
   */
  getPageAnnotations(pageNum) {
    return this.pageAnnotations.get(pageNum) || {
      pen_strokes: [],
      highlights: [],
      rotation: null,
    };
  }

  /**
   * Set all annotations (loaded from storage).
   */
  setAllAnnotations(annotMap) {
    // annotMap is { pageNum: { pen_strokes, highlights, rotation } }
    for (const [key, value] of Object.entries(annotMap)) {
      const pageNum = parseInt(key, 10);
      this.pageAnnotations.set(pageNum, value);
      
      // Apply persistent rotation
      if (value.rotation) {
        this.engine.setPageRotation(pageNum, value.rotation);
      }
    }
  }

  /**
   * Get list of pages that have been modified since last save.
   */
  getDirtyPages() {
    return [...this.dirtyPages];
  }

  /**
   * Clear dirty flags.
   */
  clearDirty() {
    this.dirtyPages.clear();
  }
}

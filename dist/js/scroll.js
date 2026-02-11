/**
 * ScrollManager — Smooth & touchpad scrolling
 *
 * - Touchpad two-finger scroll: fine-grained, ~2-3 lines per gesture
 * - Mouse wheel: larger steps
 * - PageUp/PageDown: jump one full viewport height
 * - requestAnimationFrame for smooth updates
 * - Reports current page via callback
 */

export class ScrollManager {
  constructor(viewport, engine, onPageChange) {
    this.viewport = viewport;
    this.engine = engine;
    this.onPageChange = onPageChange;

    this._lastPage = 1;
    this._raf = null;
    this._destroyed = false;

    // Touchpad detection: touchpad events have small deltaY with deltaMode 0
    this._onWheel = this._onWheel.bind(this);
    this._onScroll = this._onScroll.bind(this);
    this._onKeyDown = this._onKeyDown.bind(this);

    this.viewport.addEventListener('wheel', this._onWheel, { passive: false });
    this.viewport.addEventListener('scroll', this._onScroll, { passive: true });
    document.addEventListener('keydown', this._onKeyDown);
  }

  _onWheel(e) {
    // Don't intercept ctrl+wheel (zoom) — handled in app.js
    if (e.ctrlKey) return;

    e.preventDefault();

    // Detect if this is a touchpad scroll (smooth, small increments)
    // Touchpad typically sends deltaMode=0 with small deltaY values
    const isTouchpad = e.deltaMode === 0 && Math.abs(e.deltaY) < 60;

    let scrollAmount;
    if (isTouchpad) {
      // Fine-grained touchpad: use the delta directly but dampened (2-3 lines worth)
      // Typical line height ~20px, so 40-60px per gesture
      scrollAmount = e.deltaY * 0.8;
      // Clamp to prevent too-fast touchpad scrolling
      scrollAmount = Math.sign(scrollAmount) * Math.min(Math.abs(scrollAmount), 80);
    } else {
      // Mouse wheel: larger scroll steps (roughly half a page view)
      const step = this.viewport.clientHeight * 0.15;
      scrollAmount = e.deltaY > 0 ? step : -step;
    }

    // Apply smooth scroll using rAF
    this._smoothScroll(scrollAmount);
  }

  _smoothScroll(delta) {
    const target = this.viewport.scrollTop + delta;
    const maxScroll = this.viewport.scrollHeight - this.viewport.clientHeight;
    const clamped = Math.max(0, Math.min(target, maxScroll));

    this.viewport.scrollTop = clamped;
  }

  _onScroll() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      if (this._destroyed) return;
      this._updateCurrentPage();
    });
  }

  _onKeyDown(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

    // PageDown / Space: scroll one viewport height
    if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
      e.preventDefault();
      const jump = this.viewport.clientHeight * 0.9;
      this._smoothScroll(jump);
    }
    // PageUp / Shift+Space: scroll up one viewport height
    else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
      e.preventDefault();
      const jump = this.viewport.clientHeight * 0.9;
      this._smoothScroll(-jump);
    }
    // Arrow keys: small scroll
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      this._smoothScroll(60);
    }
    else if (e.key === 'ArrowUp') {
      e.preventDefault();
      this._smoothScroll(-60);
    }
  }

  _updateCurrentPage() {
    if (!this.engine) return;
    const page = this.engine.getCurrentPage();
    if (page !== this._lastPage) {
      this._lastPage = page;
      if (this.onPageChange) {
        this.onPageChange(page);
      }
    }
  }

  destroy() {
    this._destroyed = true;
    this.viewport.removeEventListener('wheel', this._onWheel);
    this.viewport.removeEventListener('scroll', this._onScroll);
    document.removeEventListener('keydown', this._onKeyDown);
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
  }
}

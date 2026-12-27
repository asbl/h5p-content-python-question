import { createPyodideWorker, getPyodideWorkerOptions, normalizePyodideWorkerFiles, takePreparedPyodideWorker } from './pyodide-worker-preload';

/** One worker per execution: no learner globals, modules or files survive a run. */
export default class PyodideWorkerClient {
  constructor({ onOutput = () => {}, onInput = async () => '', executionLimit = 0,
    timeoutMessage = 'Execution limit exceeded.', startupLimit = 120000 } = {}) {
    Object.assign(this, { onOutput, onInput, executionLimit, timeoutMessage, startupLimit });
  }

  run(code, options = {}) {
    this.stop();
    const data = getPyodideWorkerOptions(options);
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        if (this.worker === worker) this.stopRun = null;
        clearTimeout(timer);
        // A transferred canvas cannot be handed to a second worker. Drop it
        // with the run that created it; prepareForRun() attaches a fresh one.
        this.pendingCanvas = null;
        if (worker) worker.terminate();
        if (url) URL.revokeObjectURL(url);
        if (this.worker === worker) this.worker = null;
        if (error) reject(error);
        else resolve(result);
      };
      let worker;
      let url;
      let timer;
      try {
        ({ worker, url } = takePreparedPyodideWorker(data) || createPyodideWorker());
        this.worker = worker;
        if (this.pendingCanvas) {
          const pending = this.pendingCanvas;
          this.pendingCanvas = null;
          worker.postMessage({ type: 'attachCanvas', canvas: pending }, [pending]);
        }
        this.stopRun = () => finish(null, { stopped: true });
        const armTimer = (limit, message) => {
          clearTimeout(timer);
          timer = limit > 0 ? setTimeout(() => finish(new Error(message)), limit) : null;
        };
        armTimer(this.startupLimit, 'Python runtime loading timed out.');
        worker.onerror = (event) => finish(new Error(event.message || 'Python worker failed.'));
        worker.onmessage = async ({ data }) => {
          if (this.worker !== worker) return;
          if (data.type === 'stdout') {
            try {
              this.onOutput(data.text);
            }
            catch (error) {
              finish(error);
            }
          }
          if (data.type === 'executing') armTimer(this.executionLimit, this.timeoutMessage);
          if (data.type === 'input') {
            clearTimeout(timer);
            try {
              const value = await this.onInput(data.prompt);
              if (this.worker !== worker) return;
              worker.postMessage({ type: 'input', id: data.id, value: String(value ?? '') });
              armTimer(this.executionLimit, this.timeoutMessage);
            }
            catch (error) {
              finish(error);
            }
          }
          if (data.type === 'success') finish(null, { stopped: false });
          if (data.type === 'error') finish(new Error(data.message));
        };
        worker.postMessage({
          type: 'run',
          code: String(code || ''),
          files: normalizePyodideWorkerFiles(options.files),
          ...data,
        });
      }
      catch (error) {
        // A failed postMessage (e.g. a detached canvas) must not leave a live
        // worker behind or keep the run promise pending forever.
        finish(error);
      }
    });
  }

  /**
   * Hands the transferred OffscreenCanvas of a main-thread <canvas> to the
   * worker. The worker's document.createElement('canvas') shim returns it, so
   * pyodide/SDL renders directly into the visible canvas.
   * @param {OffscreenCanvas} canvas Transferred canvas control.
   * @returns {void}
   */
  attachCanvas(canvas) {
    if (!canvas) return;
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'attachCanvas', canvas }, [canvas]);
      }
      catch (_) {
        // A transferred OffscreenCanvas can only be handed over once. A stale
        // canvas must not break the whole run; the next run attaches a new one.
      }
      return;
    }
    // Worker not started yet (preload): queue the canvas so it is attached
    // as soon as run() creates the worker.
    this.pendingCanvas = canvas;
  }

  /**
   * Forwards a DOM input event into the worker's document shim.
   * @param {string} eventType DOM event type (click, keydown, ...).
   * @param {object} props Event properties to copy (clientX, key, ...).
   * @param {string} [target] 'canvas' to dispatch on the canvas shim.
   * @returns {void}
   */
  sendEvent(eventType, props = {}, target = 'document') {
    if (!this.worker) return;
    try {
      this.worker.postMessage({ type: 'event', eventType, props, target });
    }
    catch (_) {
      // The worker may be terminating while a DOM event is in flight. Input
      // forwarding is best effort and must never throw into a DOM listener.
    }
  }

  stop() {
    this.stopRun?.();
    return true;
  }
}

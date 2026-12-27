import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  SkulptRunnerMock,
  PyodideRunnerMock,
  CanvasRuntimeManagerMock,
  getPythonL10nValueMock,
  precachePyodideAssetsMock,
  preparePyodideWorkerMock,
  canvasManagers,
} = vi.hoisted(() => {
  const canvasManagers = [];

  const SkulptRunnerMock = vi.fn().mockImplementation(() => ({
    setup: vi.fn(async () => {}),
  }));

  const PyodideRunnerMock = vi.fn().mockImplementation(() => ({
    setup: vi.fn(async () => {}),
  }));

  const CanvasRuntimeManagerMock = vi.fn().mockImplementation(() => {
    const instance = {
      setup: vi.fn(),
      attachCanvas: vi.fn(),
    };
    canvasManagers.push(instance);
    return instance;
  });

  const getPythonL10nValueMock = vi.fn(() => 'Python runtime');
  const precachePyodideAssetsMock = vi.fn(() => Promise.resolve());
  const preparePyodideWorkerMock = vi.fn();

  return {
    SkulptRunnerMock,
    PyodideRunnerMock,
    CanvasRuntimeManagerMock,
    getPythonL10nValueMock,
    precachePyodideAssetsMock,
    preparePyodideWorkerMock,
    canvasManagers,
  };
});

vi.mock('../src/scripts/runtime/skulptrunner', () => ({
  default: SkulptRunnerMock,
}));

vi.mock('../src/scripts/runtime/pyodiderunner', () => ({
  default: PyodideRunnerMock,
}));

vi.mock('../src/scripts/runtime/canvasruntimemanager', () => ({
  default: CanvasRuntimeManagerMock,
}));

vi.mock('../src/scripts/services/python-l10n', () => ({
  getPythonL10nValue: getPythonL10nValueMock,
}));

vi.mock('../src/scripts/runtime/services/pyodide-runtime-service', () => ({
  precachePyodideAssets: precachePyodideAssetsMock,
}));

vi.mock('../src/scripts/runtime/services/pyodide-worker-preload', () => ({
  preparePyodideWorker: preparePyodideWorkerMock,
}));

let PythonRuntime;

/**
 * Creates a runtime code-container stub.
 * @param {object|null} [workspaceSnapshot] Workspace snapshot returned by the container.
 * @returns {object} Code-container stub.
 */
function createCodeContainer(workspaceSnapshot = null) {
  return {
    getCanvasManager: vi.fn(() => ({ type: 'canvas-manager' })),
    getWorkspaceSnapshot: vi.fn(() => workspaceSnapshot),
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  canvasManagers.length = 0;
  window.requestIdleCallback = undefined;

  class RuntimeBase {
    constructor(resizeActionHandler, code, options = {}) {
      this.resizeActionHandler = resizeActionHandler;
      this.code = code;
      this.options = options;
      this.codeContainer = null;
      this._basePrepared = false;
    }

    setup(codeContainer) {
      this.codeContainer = codeContainer;
    }

    prepareForRun() {
      this._basePrepared = true;
    }

    getCode() {
      return this.code;
    }

    onError(message) {
      this._error = message;
    }
  }

  globalThis.H5P = {
    ...(globalThis.H5P || {}),
    Runtime: RuntimeBase,
  };

  ({ default: PythonRuntime } = await import('../src/scripts/runtime/runtime-python.js'));
});

describe('PythonRuntime', () => {
  it('initializes with localized runtime type and configured runner type', () => {
    const runtime = new PythonRuntime(vi.fn(), 'print(1)', { runner: 'pyodide', l10n: {} });

    expect(runtime.type).toBe('Python runtime');
    expect(runtime.runnerType).toBe('pyodide');
    expect(getPythonL10nValueMock).toHaveBeenCalledWith({}, 'pythonRuntime');
  });

  it('creates and caches the skulpt runner by default', () => {
    const runtime = new PythonRuntime(vi.fn(), 'print(1)');

    const first = runtime.getRunner();
    const second = runtime.getRunner();

    expect(SkulptRunnerMock).toHaveBeenCalledTimes(1);
    expect(PyodideRunnerMock).not.toHaveBeenCalled();
    expect(first).toBe(second);
  });

  it('creates the pyodide runner when configured', () => {
    const runtime = new PythonRuntime(vi.fn(), 'print(1)', { runner: 'pyodide' });

    runtime.getRunner();

    expect(PyodideRunnerMock).toHaveBeenCalledTimes(1);
    expect(SkulptRunnerMock).not.toHaveBeenCalled();
  });

  it('creates and caches a canvas manager', () => {
    const runtime = new PythonRuntime(vi.fn(), 'print(1)');
    runtime.setup(createCodeContainer());

    const first = runtime.getCanvasManager();
    const second = runtime.getCanvasManager();

    expect(CanvasRuntimeManagerMock).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);
    expect(first.setup).toHaveBeenCalledTimes(1);
  });

  it('precaches Pyodide packages and warms a worker during idle time for miniworlds (canvas stays main-thread)', () => {
    const idleCallback = vi.fn();
    window.requestIdleCallback = idleCallback;
    const runtime = new PythonRuntime(vi.fn(), 'from miniworlds import World', { runner: 'pyodide' });

    runtime.setup(createCodeContainer());

    expect(precachePyodideAssetsMock).toHaveBeenCalledWith(runtime.options, ['miniworlds']);
    expect(idleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 });
    idleCallback.mock.calls[0][0]();
    // SDL tasks run on the main thread, so the idle preload warms a worker
    // instead of setting up the main-thread runner.
    expect(preparePyodideWorkerMock).toHaveBeenCalledWith(runtime.options);
    expect(runtime.runner.setup).not.toHaveBeenCalled();
  });

  it('preloads configured miniworlds even when the initial code has no import', () => {
    const idleCallback = vi.fn();
    window.requestIdleCallback = idleCallback;
    const runtime = new PythonRuntime(vi.fn(), 'print("Start")', {
      runner: 'pyodide',
      packages: ['miniworlds', 'numpy', 'pygame-ce'],
    });

    runtime.setup(createCodeContainer());

    expect(precachePyodideAssetsMock).toHaveBeenCalledWith(runtime.options, []);
    expect(idleCallback).toHaveBeenCalledTimes(1);
    idleCallback.mock.calls[0][0]();
    expect(preparePyodideWorkerMock).toHaveBeenCalledWith({ ...runtime.options, packages: ['numpy'] });
  });

  it('precaches and preloads non-SDL Pyodide packages during idle time', () => {
    const idleCallback = vi.fn();
    window.requestIdleCallback = idleCallback;
    const runtime = new PythonRuntime(vi.fn(), 'import numpy as np\nprint(np.arange(3))', {
      runner: 'pyodide',
      packages: ['numpy'],
      isolatedExecution: false,
    });

    runtime.setup(createCodeContainer());

    expect(precachePyodideAssetsMock).toHaveBeenCalledWith(runtime.options, ['numpy']);
    expect(idleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 });
    idleCallback.mock.calls[0][0]();
    // Without worker isolation the idle preload warms a worker so the
    // editor is not blocked; the main-thread runner is set up on first run.
    expect(preparePyodideWorkerMock).toHaveBeenCalledWith(runtime.options);
    expect(runtime.runner.setup).not.toHaveBeenCalled();
  });

  it('precaches core assets but does not fully preload Pyodide without libraries', () => {
    const idleCallback = vi.fn();
    window.requestIdleCallback = idleCallback;
    const runtime = new PythonRuntime(vi.fn(), 'print("plain")', {
      runner: 'pyodide',
      packages: [],
    });

    runtime.setup(createCodeContainer());

    expect(precachePyodideAssetsMock).toHaveBeenCalledWith(runtime.options, []);
    expect(idleCallback).not.toHaveBeenCalled();
    expect(runtime.runner.setup).not.toHaveBeenCalled();
  });

  it('does not precache for Skulpt runtimes', () => {
    const runtime = new PythonRuntime(vi.fn(), 'import numpy', { runner: 'skulpt' });

    runtime.setup(createCodeContainer());

    expect(precachePyodideAssetsMock).not.toHaveBeenCalled();
  });

  it('skips runtime preloading when cold-start measurement disables speculation', () => {
    window.__h5pDisablePyodidePreload = true;
    try {
      const runtime = new PythonRuntime(vi.fn(), 'import numpy', { runner: 'pyodide', packages: ['numpy'] });
      runtime.setup(createCodeContainer());
      expect(precachePyodideAssetsMock).not.toHaveBeenCalled();
      expect(runtime.runner.setup).not.toHaveBeenCalled();
    }
    finally {
      delete window.__h5pDisablePyodidePreload;
    }
  });

  it('returns null project snapshot for non-pyodide runner', () => {
    const workspace = { files: [{ name: 'main.py', isEntry: true, code: 'x=1' }] };
    const runtime = new PythonRuntime(vi.fn(), 'print(1)', { runner: 'skulpt' });
    runtime.setup(createCodeContainer(workspace));

    expect(runtime.getProjectSnapshot()).toBeNull();
  });

  it('returns workspace snapshot for pyodide runner', () => {
    const workspace = { files: [{ name: 'main.py', isEntry: true, code: 'x=1' }] };
    const runtime = new PythonRuntime(vi.fn(), 'print(2)', { runner: 'pyodide' });
    runtime.setup(createCodeContainer(workspace));

    expect(runtime.getProjectSnapshot()).toBe(workspace);
  });

  it('builds analysis code from project files and replaces the entry with current code', () => {
    const workspace = {
      files: [
        { name: 'main.py', isEntry: true, code: 'author code' },
        { name: 'helper.py', isEntry: false, code: 'import math' },
      ],
    };
    const runtime = new PythonRuntime(vi.fn(), 'learner code', { runner: 'pyodide' });
    runtime.setup(createCodeContainer(workspace));

    expect(runtime.getAnalysisCode()).toBe('learner code\nimport math');
  });

  it('falls back to getCode() when no project files exist', () => {
    const runtime = new PythonRuntime(vi.fn(), 'print("hello")', { runner: 'pyodide' });
    runtime.setup(createCodeContainer({ files: [] }));

    expect(runtime.getAnalysisCode()).toBe('print("hello")');
  });

  it('derives local module names from non-entry files', () => {
    const workspace = {
      files: [
        { name: 'main.py', isEntry: true, code: 'print(1)' },
        { name: 'helper.py', isEntry: false, code: '' },
        { name: 'UTILS.PY', isEntry: false, code: '' },
        { name: 'notes.txt', isEntry: false, code: '' },
      ],
    };
    const runtime = new PythonRuntime(vi.fn(), 'print(2)', { runner: 'pyodide' });
    runtime.setup(createCodeContainer(workspace));

    expect(runtime.getLocalModuleNames()).toEqual(['helper', 'UTILS', 'notes.txt']);
  });

  it('detects turtle imports in analysis code', () => {
    const runtime = new PythonRuntime(vi.fn(), 'from turtle import *');
    vi.spyOn(runtime, 'getAnalysisCode').mockReturnValue('from turtle import *');

    expect(runtime.containsTurtleCode()).toBe(true);
    expect(runtime.containsCanvasCode()).toBe(true);
  });

  it('detects SDL-related imports (pygame/miniworlds)', () => {
    const runtime = new PythonRuntime(vi.fn(), 'import pygame');
    vi.spyOn(runtime, 'getAnalysisCode').mockReturnValue('import pygame');

    expect(runtime.containsPygameCode()).toBe(true);
    expect(runtime.containsSDLCode()).toBe(true);
    expect(runtime.containsCanvasCode()).toBe(true);
  });

  it('ignores commented-out imports during canvas detection', () => {
    const runtime = new PythonRuntime(vi.fn(), '# import pygame\nprint(1)');
    vi.spyOn(runtime, 'getAnalysisCode').mockReturnValue('# import pygame\nprint(1)');

    expect(runtime.containsPygameCode()).toBe(false);
    expect(runtime.containsSDLCode()).toBe(false);
    expect(runtime.containsCanvasCode()).toBe(false);
  });

  it('ignores imports that only appear inside string literals', () => {
    const runtime = new PythonRuntime(vi.fn(), 'code = "from miniworlds import World"');
    vi.spyOn(runtime, 'getAnalysisCode').mockReturnValue('code = "from miniworlds import World"');

    expect(runtime.containsMiniworldsCode()).toBe(false);
    expect(runtime.containsSDLCode()).toBe(false);
  });

  it('ignores commented-out tkinter and turtle imports', () => {
    const runtime = new PythonRuntime(vi.fn(), '# import turtle');
    vi.spyOn(runtime, 'getAnalysisCode').mockReturnValue('# import turtle');

    expect(runtime.containsTurtleCode()).toBe(false);
    expect(runtime.containsTkinterCode()).toBe(false);
    expect(runtime.containsCanvasCode()).toBe(false);
  });

  it('detects miniworlds imports across project files before pyodide setup', async () => {
    const workspace = {
      files: [
        { name: 'main.py', isEntry: true, code: 'from scene import make_world\nmake_world()' },
        { name: 'scene.py', isEntry: false, code: 'from miniworlds import World\nworld = World(320, 240)' },
      ],
    };
    const callOrder = [];
    const runtime = new PythonRuntime(vi.fn(), 'from scene import make_world\nmake_world()', { runner: 'pyodide' });
    runtime.setup(createCodeContainer(workspace));
    runtime.runner = {
      setup: vi.fn(async () => {
        callOrder.push('setup');
      }),
    };
    runtime._canvasManager = {
      attachCanvas: vi.fn(() => {
        callOrder.push('attachCanvas');
      }),
    };

    await runtime.prepareForRun();

    expect(runtime.containsMiniworldsCode()).toBe(true);
    expect(runtime.containsCanvasCode()).toBe(true);
    expect(runtime._canvasManager.attachCanvas).toHaveBeenCalledWith('manual');
    expect(callOrder).toEqual(['attachCanvas', 'setup']);
  });

  it('returns false for canvas detection when analysis code is empty', () => {
    const runtime = new PythonRuntime(vi.fn(), '');
    vi.spyOn(runtime, 'getAnalysisCode').mockReturnValue('');

    expect(runtime.containsCanvasCode()).toBe(false);
    expect(runtime.containsTurtleCode()).toBe(false);
    expect(runtime.containsP5Code()).toBe(false);
    expect(runtime.containsPygameCode()).toBe(false);
    expect(runtime.containsMiniworldsCode()).toBe(false);
  });

  it('prepareForRun calls base prepare for skulpt and attaches canvas when needed', async () => {
    const runtime = new PythonRuntime(vi.fn(), 'import turtle', { runner: 'skulpt' });
    runtime.setup(createCodeContainer());
    vi.spyOn(runtime, 'containsCanvasCode').mockReturnValue(true);

    await runtime.prepareForRun();

    expect(runtime._basePrepared).toBe(true);
    expect(canvasManagers[0].attachCanvas).toHaveBeenCalledWith('manual');
  });

  it('prepareForRun triggers pyodide setup and forwards setup errors to onError', async () => {
    const runtime = new PythonRuntime(vi.fn(), 'print(1)', { runner: 'pyodide' });
    runtime.runner = {
      setup: vi.fn(() => Promise.reject(new Error('boom'))),
    };
    runtime._canvasManager = {
      attachCanvas: vi.fn(),
    };
    vi.spyOn(runtime, 'containsCanvasCode').mockReturnValue(false);
    const onErrorSpy = vi.spyOn(runtime, 'onError');

    await runtime.prepareForRun();

    expect(runtime.runner.setup).toHaveBeenCalledTimes(1);
    expect(onErrorSpy).toHaveBeenCalledWith('Error: boom');
    expect(runtime._basePrepared).toBe(false);
  });

  it('attaches the canvas before pyodide setup for SDL code', async () => {
    const callOrder = [];
    const runtime = new PythonRuntime(vi.fn(), 'from miniworlds import World', { runner: 'pyodide' });
    runtime.runner = {
      setup: vi.fn(async () => {
        callOrder.push('setup');
      }),
    };
    runtime._canvasManager = {
      attachCanvas: vi.fn(() => {
        callOrder.push('attachCanvas');
      }),
    };
    vi.spyOn(runtime, 'containsCanvasCode').mockReturnValue(true);

    await runtime.prepareForRun();

    expect(runtime._canvasManager.attachCanvas).toHaveBeenCalledWith('manual');
    expect(runtime.runner.setup).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(['attachCanvas', 'setup']);
  });
  it('uses isolation for console tasks with project files and package URLs, but not for graphics', () => {
    vi.stubGlobal('Worker', class {});
    try {
      const runtime = new PythonRuntime(vi.fn(), 'print(1)', { runner: 'pyodide', isolatedExecution: true });
      expect(runtime.shouldUseWorker()).toBe(true);
      runtime.code = 'import turtle';
      expect(runtime.shouldUseWorker()).toBe(false);
      runtime.code = 'print(1)';
      // Multi-file projects run in the worker: files are passed to it.
      runtime.codeContainer = createCodeContainer({ files: [{ name: 'main.py', isEntry: true }, { name: 'helper.py' }] });
      expect(runtime.shouldUseWorker()).toBe(true);
      // Custom package wheel URLs run in the worker: the URL map is passed to it.
      runtime.codeContainer = createCodeContainer();
      runtime.options.packageUrls = { custom: 'https://example.test/package.whl' };
      expect(runtime.shouldUseWorker()).toBe(true);
      // GUI/canvas packages still require the main thread.
      runtime.options.packages = ['numpy', 'matplotlib'];
      expect(runtime.shouldUseWorker()).toBe(false);
      runtime.options.packages = ['numpy'];
      runtime.code = 'import pygame';
      expect(runtime.shouldUseWorker()).toBe(false);
    }
    finally { vi.unstubAllGlobals(); }
  });

  it('keeps SDL on the DOM runner even with OffscreenCanvas and mixed packages', () => {
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('OffscreenCanvas', class {});
    try {
      const runtime = new PythonRuntime(vi.fn(), 'print(1)', {
        runner: 'pyodide', isolatedExecution: true, packages: ['numpy', 'sqlite3'],
      });
      expect(runtime.shouldUseWorker()).toBe(true);
      runtime.options.packages.push('miniworlds', 'pygame-ce');
      expect(runtime.shouldUseWorker()).toBe(false);
      runtime.options.packages = [];
      runtime.code = 'import pygame';
      expect(runtime.shouldUseWorker()).toBe(false);
    }
    finally { vi.unstubAllGlobals(); }
  });

  it('does not use the worker bridge when OffscreenCanvas is unavailable', () => {
    vi.stubGlobal('Worker', class {});
    try {
      const runtime = new PythonRuntime(vi.fn(), 'import miniworlds', {
        runner: 'pyodide', isolatedExecution: true, packages: ['miniworlds', 'numpy'],
      });
      expect(typeof OffscreenCanvas).toBe('undefined');
      expect(runtime.shouldUseWorker()).toBe(false);
    }
    finally { vi.unstubAllGlobals(); }
  });

  it.each(['import os, tkinter', 'from tkinter.ttk import Button', 'import  tkinter', 'import os, turtle'])('detects GUI imports consistently: %s', (code) => {
    const runtime = new PythonRuntime(vi.fn(), code);
    vi.spyOn(runtime, 'getAnalysisCode').mockReturnValue(code);
    expect(runtime.containsTkinterCode()).toBe(true);
    expect(runtime.containsCanvasCode()).toBe(true);
    if (code.includes('turtle')) expect(runtime.containsTurtleCode()).toBe(true);
  });

  it('does not treat a local tkinter module as a GUI dependency', () => {
    const runtime = new PythonRuntime(vi.fn(), 'import tkinter');
    vi.spyOn(runtime, 'getAnalysisCode').mockReturnValue('import tkinter');
    vi.spyOn(runtime, 'getLocalModuleNames').mockReturnValue(['tkinter']);
    expect(runtime.containsTkinterCode()).toBe(false);
  });

});

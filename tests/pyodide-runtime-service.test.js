import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetScriptLoaderCache } from '@libcodetools/scripts/services/script-loader';
import { registerTestAsset } from './setup.js';

import {
  clearPyodideExecutionLimit,
  ensurePyodideScript,
  getLoadedPyodidePackages,
  getPyodideRuntimeInput,
  getSharedPyodide,
  installPyodideRuntimeCompatibility,
  normalizePyodideScriptUrl,
  precachePyodideAssets,
  resetSharedPyodideRuntimeState,
  resolveMiniworldsWheelUrl,
  setPyodideExecutionLimit,
  setActivePyodideRuntime,
  setActivePyodideSDLCanvas,
  sharedPyodideRuntimeState,
  shouldCachePyodideFetch,
  warmPyodidePackageImports,
  writePyodideRuntimeOutput,
} from '../src/scripts/runtime/services/pyodide-runtime-service.js';
import { PYTHON_GUI_WHEEL_URLS } from '../src/scripts/services/python-gui-packages';
import { cleanupStalePyodideFetchCaches, installPyodideFetchCache, MINIWORLDS_PINNED_VERSIONS } from '../src/scripts/runtime/services/pyodide-precache-service.js';

const pinnedMiniworldsVersion = MINIWORLDS_PINNED_VERSIONS.miniworlds;
const miniworldsMetadataUrl = `https://pypi.org/pypi/miniworlds/${pinnedMiniworldsVersion}/json`;
const miniworldsWheelUrl = `https://files.pythonhosted.org/packages/miniworlds-${pinnedMiniworldsVersion}-py3-none-any.whl`;

describe('Pyodide runtime service', () => {
  beforeEach(() => {
    resetScriptLoaderCache();
    resetSharedPyodideRuntimeState();
    window.loadPyodide = undefined;
    delete window.H5PIntegration;
    registerTestAsset('https://static.example.com/pyodide/pyodide.js');
    registerTestAsset('https://cdn.example.com/pyodide/pyodide.js');
  });

  it('routes output and input through the active runtime handlers', async () => {
    const outputHandler = vi.fn();
    const inputHandler = vi.fn(() => '42');

    setActivePyodideRuntime({
      l10n: { pythonInputPrompt: 'Input:' },
      outputHandler,
      inputHandler,
    });

    writePyodideRuntimeOutput('ready');

    expect(outputHandler).toHaveBeenCalledWith('ready', true);
    expect(await getPyodideRuntimeInput()).toBe('42');
    expect(inputHandler).toHaveBeenCalledWith('Input:');
  });

  it('returns an empty string when no runtime input handler exists', async () => {
    expect(await getPyodideRuntimeInput('Prompt')).toBe('');
  });

  it('keeps only one SDL canvas bound to the shared canvas id', () => {
    const firstCanvas = document.createElement('canvas');
    const secondCanvas = document.createElement('canvas');

    setActivePyodideSDLCanvas(firstCanvas);
    setActivePyodideSDLCanvas(secondCanvas);

    expect(firstCanvas.id).toMatch(/^canvas-inactive-/);
    expect(secondCanvas.id).toBe('canvas');
    expect(sharedPyodideRuntimeState.activeSDLCanvas).toBe(secondCanvas);
  });

  it('releases the active SDL canvas binding when cleared', () => {
    const canvas = document.createElement('canvas');

    setActivePyodideSDLCanvas(canvas);
    setActivePyodideSDLCanvas(null);

    expect(canvas.id).toMatch(/^canvas-inactive-/);
    expect(sharedPyodideRuntimeState.activeSDLCanvas).toBeNull();
  });

  it('falls back to a non-H5P UUID source when H5P.createUUID is unavailable', () => {
    const previousCreateUUID = globalThis.H5P.createUUID;
    delete globalThis.H5P.createUUID;

    try {
      const firstCanvas = document.createElement('canvas');
      const secondCanvas = document.createElement('canvas');

      setActivePyodideSDLCanvas(firstCanvas);
      setActivePyodideSDLCanvas(secondCanvas);

      expect(firstCanvas.id).toMatch(/^canvas-inactive-/);
      expect(secondCanvas.id).toBe('canvas');
    }
    finally {
      globalThis.H5P.createUUID = previousCreateUUID;
    }
  });

  it('installs and clears the execution-limit trace helpers', async () => {
    const pyodide = {
      runPythonAsync: vi.fn().mockResolvedValue(undefined),
    };

    await setPyodideExecutionLimit(pyodide, 1200.8, 'Program exceeded the execution time limit.');

    expect(pyodide.runPythonAsync).toHaveBeenNthCalledWith(
      2,
      '_h5p_set_execution_limit(1200, "Program exceeded the execution time limit.")',
    );

    await clearPyodideExecutionLimit(pyodide);

    expect(pyodide.runPythonAsync).toHaveBeenLastCalledWith('_h5p_clear_execution_limit()');
  });

  it('clears execution-limit helpers instead of installing a non-positive limit', async () => {
    const pyodide = {
      runPythonAsync: vi.fn().mockResolvedValue(undefined),
    };

    await setPyodideExecutionLimit(pyodide, 'invalid', 'Program exceeded the execution time limit.');

    expect(pyodide.runPythonAsync).toHaveBeenNthCalledWith(
      2,
      '_h5p_clear_execution_limit()',
    );
  });

  it('hides the pygame support prompt during compatibility bootstrap', async () => {
    const pyodide = {
      runPythonAsync: vi.fn().mockResolvedValue(undefined),
    };

    await installPyodideRuntimeCompatibility(pyodide);

    expect(pyodide.runPythonAsync).toHaveBeenCalledTimes(1);
    expect(pyodide.runPythonAsync.mock.calls[0][0]).toContain("_h5p_os.environ['PYGAME_HIDE_SUPPORT_PROMPT'] = '1'");
  });

  it('scopes pygame-ce\'s native SDL keyboard capture to the active canvas', async () => {
    // Regression test: pygame-ce's emscripten SDL2 build binds its own
    // keyboard listener to the whole document by default, which swallows
    // keystrokes meant for an unrelated input() dialog no matter where DOM
    // focus actually is. SDL_EMSCRIPTEN_KEYBOARD_ELEMENT must be set before
    // the first pygame.init() to scope that listener to the canvas.
    const pyodide = {
      runPythonAsync: vi.fn().mockResolvedValue(undefined),
    };

    await installPyodideRuntimeCompatibility(pyodide);

    expect(pyodide.runPythonAsync.mock.calls[0][0]).toContain(
      "_h5p_os.environ['SDL_EMSCRIPTEN_KEYBOARD_ELEMENT'] = '#h5p-pyodide-sdl-canvas'",
    );
  });

  it('reuses one shared Pyodide instance and routes output through the active runtime', async () => {
    const runtimeA = { outputHandler: vi.fn(), inputHandler: vi.fn(() => 'A'), l10n: {} };
    const runtimeB = { outputHandler: vi.fn(), inputHandler: vi.fn(() => 'B'), l10n: {} };

    window.loadPyodide = vi
      .fn()
      .mockImplementation(({ stdout, stderr }) => Promise.resolve({
        globals: { set: vi.fn() },
        runPythonAsync: vi.fn().mockResolvedValue(undefined),
        _stdout: stdout,
        _stderr: stderr,
      }));

    const firstPyodide = await getSharedPyodide({}, runtimeA);
    const secondPyodide = await getSharedPyodide({}, runtimeB);

    expect(firstPyodide).toBe(secondPyodide);
    setActivePyodideRuntime(runtimeA);
    firstPyodide._stdout('first');
    setActivePyodideRuntime(runtimeB);
    secondPyodide._stdout('second');

    expect(runtimeA.outputHandler).toHaveBeenCalledWith('first', true);
    expect(runtimeB.outputHandler).toHaveBeenCalledWith('second', true);
  });

  it('tracks loaded packages per Pyodide instance', () => {
    const firstPyodide = {};
    const secondPyodide = {};

    getLoadedPyodidePackages(firstPyodide).add('numpy');

    expect(getLoadedPyodidePackages(firstPyodide).has('numpy')).toBe(true);
    expect(getLoadedPyodidePackages(secondPyodide).has('numpy')).toBe(false);
  });

  it('normalizes custom Pyodide script URLs and derived index directories', () => {
    expect(normalizePyodideScriptUrl('https://static.example.com/pyodide/')).toEqual({
      scriptUrl: 'https://static.example.com/pyodide/pyodide.js',
      indexURL: 'https://static.example.com/pyodide/',
    });

    expect(normalizePyodideScriptUrl('https://static.example.com/pyodide/pyodide.js')).toEqual({
      scriptUrl: 'https://static.example.com/pyodide/pyodide.js',
      indexURL: 'https://static.example.com/pyodide/',
    });
  });

  it('caches concrete wheels but leaves PyPI release metadata fresh', () => {
    const pyodideUrl = 'https://cdn.example.com/pyodide/pyodide.js';

    expect(shouldCachePyodideFetch(
      'https://files.pythonhosted.org/packages/aa/bb/miniworlds-3.6.0-py3-none-any.whl',
      pyodideUrl,
    )).toBe(true);
    expect(shouldCachePyodideFetch(
      'https://content.example.com/packages/miniworlds-3.6.0-py3-none-any.whl',
      pyodideUrl,
    )).toBe(true);
    expect(shouldCachePyodideFetch('https://pypi.org/simple/miniworlds/', pyodideUrl)).toBe(false);
    expect(shouldCachePyodideFetch('https://pypi.org/pypi/miniworlds/json', pyodideUrl)).toBe(false);
  });

  it('precaches the core runtime and configured Pyodide package wheels', async () => {
    const originalFetch = window.fetch;
    const fetchedUrls = [];
    const lock = {
      packages: {
        numpy: { file_name: 'numpy-test.whl' },
        'pygame-ce': { file_name: 'pygame-test.whl' },
      },
    };
    window.fetch = vi.fn(async (url) => {
      fetchedUrls.push(String(url));
      return {
        ok: true,
        clone: () => ({ json: async () => lock }),
      };
    });

    await precachePyodideAssets({
      pyodideCdnUrl: 'https://static.example.com/pyodide/',
      packages: ['numpy', 'pygame-ce'],
      persistentPyodideCache: false,
    });

    expect(fetchedUrls).toEqual(expect.arrayContaining([
      'https://static.example.com/pyodide/pyodide-lock.json',
      'https://static.example.com/pyodide/pyodide.asm.js',
      'https://static.example.com/pyodide/pyodide.asm.wasm',
      'https://static.example.com/pyodide/python_stdlib.zip',
      'https://static.example.com/pyodide/numpy-test.whl',
      'https://static.example.com/pyodide/pygame-test.whl',
    ]));
    expect(fetchedUrls).not.toContain('https://static.example.com/pyodide/pyodide.js');
    window.fetch = originalFetch;
  });

  it('returns streaming responses before the cache write completes and shares concurrent downloads', async () => {
    let finishWrite;
    const cache = {
      match: vi.fn(async () => undefined),
      put: vi.fn(() => new Promise((resolve) => { finishWrite = resolve; })),
    };
    const fetch = vi.fn(async () => new Response('wasm bytes'));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('caches', { open: vi.fn(async () => cache) });
    installPyodideFetchCache('https://cdn.example.com/pyodide.js');
    const first = await window.fetch('https://cdn.example.com/pyodide.asm.wasm');
    // Both bodies must remain independently readable while cache.put is pending.
    const second = await window.fetch('https://cdn.example.com/pyodide.asm.wasm');
    expect(await first.text()).toBe('wasm bytes');
    expect(await second.text()).toBe('wasm bytes');
    expect(fetch).toHaveBeenCalledOnce();
    expect(sharedPyodideRuntimeState.fetchCacheInflight.size).toBe(1);
    finishWrite();
    await vi.waitFor(() => expect(sharedPyodideRuntimeState.fetchCacheInflight.size).toBe(0));
  });

  it('returns network data even when persistent caching fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('usable')));
    vi.stubGlobal('caches', { open: vi.fn(async () => ({
      match: async () => undefined,
      put: async () => { throw new Error('quota exceeded'); },
    })) });
    installPyodideFetchCache('https://cdn.example.com/pyodide.js');
    const response = await window.fetch('https://cdn.example.com/python_stdlib.zip');
    expect(await response.text()).toBe('usable');
    await vi.waitFor(() => expect(sharedPyodideRuntimeState.fetchCacheInflight.size).toBe(0));
  });

  it('starts package downloads when the lock file arrives, before the core finishes', async () => {
    let releaseCore;
    const core = new Promise((resolve) => { releaseCore = resolve; });
    const originalFetch = window.fetch;
    const fetch = vi.fn(async (url) => {
      if (url.endsWith('pyodide-lock.json')) {
        return { ok: true, clone: () => ({ json: async () => ({ packages: { numpy: { file_name: 'numpy.whl' } } }) }) };
      }
      if (url.endsWith('numpy.whl')) return { ok: true };
      return core;
    });
    window.fetch = fetch;
    try {
      const preload = precachePyodideAssets({
        pyodideCdnUrl: 'https://cdn.example.com/', packages: ['numpy'], persistentPyodideCache: false,
      });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith('https://cdn.example.com/numpy.whl', expect.objectContaining({ signal: expect.any(AbortSignal) })));
      releaseCore({ ok: true });
      await preload;
    }
    finally {
      releaseCore({ ok: true });
      window.fetch = originalFetch;
    }
  });

  it('precaches the pinned backend for guizero and honors configured wheel URLs', async () => {
    const originalFetch = window.fetch;
    window.fetch = vi.fn(async () => ({
      ok: true,
      clone: () => ({ json: async () => ({ packages: {} }) }),
    }));
    try {
      await precachePyodideAssets({ persistentPyodideCache: false }, ['guizero']);
      expect(window.fetch).toHaveBeenCalledWith(PYTHON_GUI_WHEEL_URLS['tkinter-web-backend'], expect.objectContaining({ signal: expect.any(AbortSignal) }));
      window.fetch.mockClear();
      const url = 'https://example.org/tkinter_web_backend-0.1.4-py3-none-any.whl';
      await precachePyodideAssets({
        persistentPyodideCache: false,
        packageUrls: { 'tkinter-web-backend': url },
      }, ['guizero']);
      expect(window.fetch).toHaveBeenCalledWith(url, expect.objectContaining({ signal: expect.any(AbortSignal) }));
      expect(window.fetch).not.toHaveBeenCalledWith(PYTHON_GUI_WHEEL_URLS['tkinter-web-backend'], expect.anything());
    }
    finally {
      window.fetch = originalFetch;
    }
  });

  it('resolves the pinned Miniworlds wheel version without caching PyPI metadata', async () => {
    const originalFetch = window.fetch;
    window.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        info: { version: pinnedMiniworldsVersion },
        urls: [{
          packagetype: 'bdist_wheel',
          filename: `miniworlds-${pinnedMiniworldsVersion}-py3-none-any.whl`,
          url: miniworldsWheelUrl,
        }],
      }),
    }));

    await expect(resolveMiniworldsWheelUrl()).resolves.toBe(
      miniworldsWheelUrl,
    );
    expect(window.fetch).toHaveBeenCalledWith(
      miniworldsMetadataUrl,
      { cache: 'no-store' },
    );
    window.fetch = originalFetch;
  });

  it('starts resolving Miniworlds wheel URLs while core assets are still downloading', async () => {
    const originalFetch = window.fetch;
    try {
      window.localStorage?.removeItem('h5p-pythonquestion-miniworlds-wheel-cache-v1');
    }
    catch (_) {
      // Storage can be unavailable in the test environment.
    }
    const fetchLog = [];

    window.fetch = vi.fn(async (url) => {
      const requestUrl = String(url);
      fetchLog.push(requestUrl);

      if (requestUrl === miniworldsMetadataUrl) {
        return {
          ok: true,
          json: async () => ({
            info: { version: pinnedMiniworldsVersion },
            urls: [{
              packagetype: 'bdist_wheel',
              filename: `miniworlds-${pinnedMiniworldsVersion}-py3-none-any.whl`,
              url: miniworldsWheelUrl,
            }],
          }),
        };
      }

      if (requestUrl.endsWith('pyodide-lock.json')) {
        return {
          ok: true,
          clone: () => ({ json: async () => ({ packages: {} }) }),
        };
      }

      // Core assets resolve slowly; a resolver serialized behind the core
      // downloads would only log the PyPI lookup after the lock request.
      await new Promise((resolve) => {
        setTimeout(resolve, 25);
      });
      return { ok: true };
    });

    await precachePyodideAssets({
      pyodideCdnUrl: 'https://static.example.com/pyodide/',
      packages: ['miniworlds'],
      persistentPyodideCache: false,
    });

    const metadataIndex = fetchLog.indexOf(miniworldsMetadataUrl);
    const lockIndex = fetchLog.indexOf('https://static.example.com/pyodide/pyodide-lock.json');
    expect(metadataIndex).toBeGreaterThanOrEqual(0);
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(metadataIndex).toBeLessThan(lockIndex);
    expect(fetchLog).toContain(miniworldsWheelUrl);
    window.fetch = originalFetch;
  });

  it('loads a custom Pyodide script URL exactly once', async () => {
    const appendSpy = vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
      queueMicrotask(() => {
        window.loadPyodide = vi.fn();
        node.onload?.();
      });

      return node;
    });

    await ensurePyodideScript('https://static.example.com/pyodide/pyodide.js');

    expect(appendSpy).toHaveBeenCalledTimes(1);
    expect(appendSpy.mock.calls[0][0].src).toBe('https://static.example.com/pyodide/pyodide.js');

    appendSpy.mockRestore();
  });

  it('applies the host CSP nonce to the injected Pyodide script', async () => {
    window.H5PIntegration = { nonce: 'host-nonce' };
    const appendSpy = vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
      queueMicrotask(() => {
        window.loadPyodide = vi.fn();
        node.onload?.();
      });

      return node;
    });

    await ensurePyodideScript('https://static.example.com/pyodide/pyodide.js');

    expect(appendSpy.mock.calls[0][0].getAttribute('nonce')).toBe('host-nonce');

    appendSpy.mockRestore();
  });

  it('passes the derived indexURL when creating a shared Pyodide instance', async () => {
    const runtime = { outputHandler: vi.fn(), inputHandler: vi.fn(() => 'A'), l10n: {} };

    window.loadPyodide = vi
      .fn()
      .mockImplementation(({ stdout, stderr }) => Promise.resolve({
        globals: { set: vi.fn() },
        runPythonAsync: vi.fn().mockResolvedValue(undefined),
        _stdout: stdout,
        _stderr: stderr,
      }));

    await getSharedPyodide({ pyodideCdnUrl: 'https://static.example.com/pyodide/' }, runtime);

    expect(window.loadPyodide).toHaveBeenCalledWith(expect.objectContaining({
      indexURL: 'https://static.example.com/pyodide/',
    }));
  });

  it('warms Python imports for safe loaded packages, mapping installable names back to import names', async () => {
    const pyodide = { runPythonAsync: vi.fn().mockResolvedValue(undefined) };

    await warmPyodidePackageImports(pyodide, ['numpy', { package: 'pygame-ce' }, 'miniworlds-data']);

    expect(pyodide.runPythonAsync).toHaveBeenCalledTimes(1);
    const code = pyodide.runPythonAsync.mock.calls[0][0];
    expect(code).toContain('import numpy');
    expect(code).not.toContain('import pygame');
    expect(code).not.toContain('import miniworlds_data');
  });

  it('skips warming when no configured package maps to a known Python import', async () => {
    const pyodide = { runPythonAsync: vi.fn().mockResolvedValue(undefined) };

    await warmPyodidePackageImports(pyodide, []);

    expect(pyodide.runPythonAsync).not.toHaveBeenCalled();
  });
});

describe('Pyodide precache fetch hygiene', () => {
  it('deletes older fetch-cache versions but keeps the current one', async () => {
    const deleted = [];
    vi.stubGlobal('caches', {
      keys: vi.fn(async () => [
        'h5p-pythonquestion-pyodide-fetch-v2',
        'h5p-pythonquestion-pyodide-fetch-v3',
        'h5p-pythonquestion-pyodide-fetch-v4',
        'other-library-cache',
      ]),
      delete: vi.fn(async (name) => { deleted.push(name); return true; }),
    });

    await cleanupStalePyodideFetchCaches();

    expect(deleted.sort()).toEqual([
      'h5p-pythonquestion-pyodide-fetch-v2',
      'h5p-pythonquestion-pyodide-fetch-v4',
    ]);
    vi.unstubAllGlobals();
  });

  it('precache fetches carry an abort timeout', async () => {
    const originalFetch = window.fetch;
    window.fetch = vi.fn(async () => ({ ok: true, clone: () => ({ json: async () => ({ packages: {} }) }) }));
    try {
      await precachePyodideAssets({ pyodideCdnUrl: 'https://cdn.example.com/', persistentPyodideCache: false });
      const calls = window.fetch.mock.calls;
      expect(calls.length).toBeGreaterThan(0);
      calls.forEach(([, init]) => {
        expect(init?.signal).toBeInstanceOf(AbortSignal);
      });
    }
    finally {
      window.fetch = originalFetch;
    }
  });
});

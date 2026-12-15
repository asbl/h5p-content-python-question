import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createPythonL10n: vi.fn((l10n = {}, fallbackL10n = {}) => ({ ...fallbackL10n, ...l10n })),
  getSharedPyodide: vi.fn(async () => ({ type: 'pyodide' })),
  loadMissingPyodidePackages: vi.fn(async () => {}),
  precachePyodideAssets: vi.fn(async () => {}),
  warmPyodidePackageImports: vi.fn(async () => {}),
  preparePyodideWorker: vi.fn(),
}));

vi.mock('../src/scripts/container/container-python', () => ({
  default: class PythonCodeContainerMock {},
}));

vi.mock('../src/scripts/runtime/runtime-manual-python', () => ({
  default: class PythonManualRuntimeMock {},
}));

vi.mock('../src/scripts/runtime/runtime-test-python', () => ({
  default: class PythonTestRuntimeMock {},
}));

vi.mock('../src/scripts/services/python-l10n', () => ({
  createPythonL10n: mocks.createPythonL10n,
}));

vi.mock('../src/scripts/runtime/services/pyodide-runtime-service', () => ({
  getSharedPyodide: mocks.getSharedPyodide,
  precachePyodideAssets: mocks.precachePyodideAssets,
  warmPyodidePackageImports: mocks.warmPyodidePackageImports,
}));

vi.mock('../src/scripts/runtime/services/pyodide-package-service', () => ({
  loadMissingPyodidePackages: mocks.loadMissingPyodidePackages,
}));
vi.mock('../src/scripts/runtime/services/pyodide-worker-preload', () => ({
  preparePyodideWorker: mocks.preparePyodideWorker,
}));

const { default: PythonQuestion } = await import('../src/scripts/h5p-python-question.js');

describe('PythonQuestion', () => {
  beforeEach(() => {
    mocks.createPythonL10n.mockClear();
    mocks.getSharedPyodide.mockClear();
    mocks.loadMissingPyodidePackages.mockClear();
    mocks.precachePyodideAssets.mockClear();
    mocks.warmPyodidePackageImports.mockClear();
    mocks.preparePyodideWorker.mockClear();
    delete window.__h5pDisablePyodidePreload;
    window.requestIdleCallback = vi.fn();
    document.head.innerHTML = '';
  });

  it('does not require inherited isMultipleChoiceQuestion during construction', () => {
    const question = new PythonQuestion({
      gradingSettings: {
        gradingMethod: 'multipleChoice',
      },
    }, 42);

    expect(question.isCodeQuestionMultipleChoice()).toBe(true);
    expect(question.codeTester).toBeUndefined();
  });

  it('normalizes runtime and container options from params', async () => {
    const question = new PythonQuestion({
      l10n: { localValue: 'child' },
      pythonRunner: 'pyodide',
      pyodideOptions: {
        pyodideCdnUrl: 'https://static.example.com/pyodide/pyodide.js',
        packages: [
          'numpy',
          { package: 'pygame-ce' },
          { package: { value: 'sqlite3' } },
          { value: 'numpy' },
          { package: '' },
        ],
      },
      editorSettings: {
        startingCode: '',
        allowAddingFiles: true,
        options: {
          defaultImages: [
            {
              image: { path: 'uploads/background.png' },
              fileName: 'background.png',
            },
          ],
        },
        sourceFiles: [
          {
            fileName: 'helper.py',
            code: 'VALUE = 1',
            visibleToLearner: true,
            learnerEditable: true,
          },
        ],
      },
      advancedOptions: {
        disableOutputPopups: true,
        enableImageUploads: true,
        enableSoundUploads: true,
        enableSaveLoadButtons: false,
        enablePythonTutor: true,
        enableDiagnosticLogs: true,
        enableRuffDiagnostics: false,
        enablePyreflyDiagnostics: true,
        blocklyCdnUrl: 'https://static.example.com/blockly/',
        codeMirrorCdnUrl: 'https://static.example.com/codemirror/',
        markdownCdnUrl: 'https://static.example.com/markdown/',
        mermaidCdnUrl: '',
        fontAwesomeCdnUrl: 'https://static.example.com/fontawesome.css',
        sweetAlertCdnUrl: 'https://static.example.com/sweetalert/',
        jsZipCdnUrl: 'https://static.example.com/jszip/',
        p5CdnUrl: 'https://static.example.com/p5/p5.min.js',
        skulptCdnUrl: 'https://static.example.com/skulpt/skulpt.min.js',
        sqlJsUrl: 'https://static.example.com/sql.js/sql-wasm.js',
        ruffCdnUrl: 'https://static.example.com/ruff/ruff_wasm.js',
        pyreflyCdnUrl: 'https://static.example.com/pyrefly/pyrefly_wasm.js',
        pyreflyWasmUrl: 'https://static.example.com/pyrefly/pyrefly_wasm_bg.wasm',
        execLimit: 1800,
      },
    }, 42);

    expect(mocks.createPythonL10n).toHaveBeenCalledTimes(2);
    expect(mocks.createPythonL10n).toHaveBeenNthCalledWith(1);
    expect(mocks.createPythonL10n).toHaveBeenNthCalledWith(2, {}, { parentValue: 'parent' });
    expect(question.pythonRunner).toBe('pyodide');
    expect(question.getPyodidePackages()).toEqual(['numpy', 'pygame-ce', 'sqlite3']);
    expect(mocks.precachePyodideAssets).toHaveBeenCalledWith(
      expect.objectContaining({
        runner: 'pyodide',
        packages: ['numpy', 'pygame-ce', 'sqlite3'],
        packageUrls: {},
      }),
      ['numpy', 'pygame-ce', 'sqlite3'],
    );
    expect(window.requestIdleCallback).not.toHaveBeenCalled();
    await question._earlyPyodidePreloadPromise;
    expect(mocks.getSharedPyodide).toHaveBeenCalledWith(
      expect.objectContaining({
        runner: 'pyodide',
        packages: ['numpy', 'pygame-ce', 'sqlite3'],
      }),
    );
    expect(question.getRuntimeOptions()).toEqual({
      runner: 'pyodide',
      isolatedExecution: true,
      l10n: question.runtimeL10n,
      packages: ['numpy', 'pygame-ce', 'sqlite3'],
      packageUrls: {},
      disableOutputPopups: true,
      enableDiagnosticLogs: true,
      blocklyCdnUrl: 'https://static.example.com/blockly/',
      codeMirrorCdnUrl: 'https://static.example.com/codemirror/',
      fontAwesomeCdnUrl: 'https://static.example.com/fontawesome.css',
      sweetAlertCdnUrl: 'https://static.example.com/sweetalert/',
      p5CdnUrl: 'https://static.example.com/p5/p5.min.js',
      skulptCdnUrl: 'https://static.example.com/skulpt/skulpt.min.js',
      sqlJsUrl: 'https://static.example.com/sql.js/sql-wasm.js',
      pyodideCdnUrl: 'https://static.example.com/pyodide/pyodide.js',
      executionLimit: 1800,
      projectStorageEnabled: true,
    });
    expect(question.getCodeContainerOptions()).toEqual({
      fromParent: true,
      hasConsole: true,
      consoleBelowCanvas: true,
      pythonPackages: ['numpy', 'pygame-ce', 'sqlite3'],
      enableImageUploads: true,
      enableSoundUploads: true,
      showSaveLoadButtons: false,
      enablePythonTutor: true,
      enableDiagnosticLogs: true,
      enableRuffDiagnostics: false,
      enablePyreflyDiagnostics: true,
      projectStorageEnabled: true,
      entryFileName: 'main.py',
      allowAddingFiles: true,
      sourceFiles: [
        {
          name: 'helper.py',
          code: 'VALUE = 1',
          visible: true,
          editable: true,
          blocklyWorkspaceState: null,
        },
      ],
      defaultImages: [
        {
          path: 'uploads/background.png',
          fileName: 'background.png',
        },
      ],
      downloadFilename: 'main.py',
      projectDownloadFilename: 'python-project.zip',
      projectBundleType: 'h5p-python-question-project',
      indentUnit: 4,
      tabSize: 4,
      editorMode: 'code',
      blocklyCategories: null,
      blocklyWorkspaceState: null,
      blocklyPackages: ['numpy', 'pygame-ce', 'sqlite3'],
      blocklyCdnUrl: 'https://static.example.com/blockly/',
      codeMirrorCdnUrl: 'https://static.example.com/codemirror/',
      markdownCdnUrl: 'https://static.example.com/markdown/',
      mermaidCdnUrl: '',
      fontAwesomeCdnUrl: 'https://static.example.com/fontawesome.css',
      sweetAlertCdnUrl: 'https://static.example.com/sweetalert/',
      jsZipCdnUrl: 'https://static.example.com/jszip/',
      ruffCdnUrl: 'https://static.example.com/ruff/ruff_wasm.js',
      pyreflyCdnUrl: 'https://static.example.com/pyrefly/pyrefly_wasm.js',
      pyreflyWasmUrl: 'https://static.example.com/pyrefly/pyrefly_wasm_bg.wasm',
    });
    expect(question.getAdvancedOption('enableSoundUploads')).toBe(true);
    expect(question.getAdvancedOption('missingOption')).toBe(false);
    expect(question.shouldEnableSoundUploads()).toBe(true);
    expect(question.shouldEnableSaveLoadButtons()).toBe(false);
    expect(question.shouldEnablePythonTutor()).toBe(true);
  });

  it('supports the object-based pyodide package format and default runner', () => {
    const question = new PythonQuestion({
      pyodideOptions: {
        packages: [
          { package: 'matplotlib' },
          { package: { value: 'pygame-ce' } },
          { value: 'matplotlib' },
        ],
      },
      advancedOptions: {},
    }, 7);

    expect(question.pythonRunner).toBe('skulpt');
    expect(question.getPyodidePackages()).toEqual(['matplotlib', 'pygame-ce']);
    expect(question.shouldEnableImageUploads()).toBe(false);
    expect(question.shouldEnablePythonTutor()).toBe(false);
    expect(question.getCodeContainerOptions()).toEqual({
      fromParent: true,
      hasConsole: true,
      consoleBelowCanvas: true,
      pythonPackages: ['matplotlib', 'pygame-ce'],
      enableImageUploads: false,
      enableSoundUploads: false,
      showSaveLoadButtons: true,
      enablePythonTutor: false,
      enableDiagnosticLogs: false,
      enableRuffDiagnostics: true,
      enablePyreflyDiagnostics: false,
      projectStorageEnabled: false,
      entryFileName: 'main.py',
      allowAddingFiles: false,
      sourceFiles: [],
      defaultImages: [],
      downloadFilename: 'main.py',
      projectDownloadFilename: 'python-project.zip',
      projectBundleType: 'h5p-python-question-project',
      indentUnit: 4,
      tabSize: 4,
      editorMode: 'code',
      blocklyCategories: null,
      blocklyWorkspaceState: null,
      blocklyPackages: [],
      blocklyCdnUrl: '',
      codeMirrorCdnUrl: '',
      markdownCdnUrl: '',
      mermaidCdnUrl: '',
      fontAwesomeCdnUrl: '',
      sweetAlertCdnUrl: '',
      jsZipCdnUrl: '',
      ruffCdnUrl: '',
      pyreflyCdnUrl: '',
      pyreflyWasmUrl: '',
    });
    expect(question.getRuntimeOptions().executionLimit).toBe(0);
    expect(question.getRuntimeOptions().projectStorageEnabled).toBe(false);
    expect(question.getRuntimeOptions()).toMatchObject({
      blocklyCdnUrl: '',
      codeMirrorCdnUrl: '',
      fontAwesomeCdnUrl: '',
      sweetAlertCdnUrl: '',
      p5CdnUrl: '',
      skulptCdnUrl: '',
      sqlJsUrl: '',
      pyodideCdnUrl: '',
    });
    expect(mocks.precachePyodideAssets).not.toHaveBeenCalled();
  });

  it('loads configured Pyodide packages during the early idle preload', async () => {
    const question = new PythonQuestion({
      pythonRunner: 'pyodide',
      pyodideOptions: {
        packages: ['numpy'],
      },
      advancedOptions: { isolatedExecution: false },
    }, 8);

    const idleCallback = window.requestIdleCallback.mock.calls[0][0];
    await idleCallback();

    expect(mocks.getSharedPyodide).toHaveBeenCalledWith(
      expect.objectContaining({
        runner: 'pyodide',
        packages: ['numpy'],
      }),
    );
    expect(mocks.loadMissingPyodidePackages).toHaveBeenCalledWith({ type: 'pyodide' }, ['numpy'], {
      packageUrls: {},
    });
    expect(mocks.warmPyodidePackageImports).toHaveBeenCalledWith({ type: 'pyodide' }, ['numpy']);
  });

  it('warms the core interpreter during idle time without additional packages', async () => {
    const question = new PythonQuestion({ pythonRunner: 'pyodide', advancedOptions: { isolatedExecution: false } }, 20);
    expect(mocks.getSharedPyodide).not.toHaveBeenCalled();
    await window.requestIdleCallback.mock.calls[0][0]();
    expect(mocks.getSharedPyodide).toHaveBeenCalledWith(
      expect.objectContaining({ packages: [] }),
    );
    expect(question._earlyPyodidePreloadPromise).toBeDefined();
  });

  it('disables immediate and idle preloading for cold-start benchmarks', () => {
    window.__h5pDisablePyodidePreload = true;
    for (const packages of [[], ['numpy'], ['miniworlds']]) {
      new PythonQuestion({ pythonRunner: 'pyodide', pyodideOptions: { packages } }, 21);
    }
    expect(window.requestIdleCallback).not.toHaveBeenCalled();
    expect(mocks.precachePyodideAssets).not.toHaveBeenCalled();
    expect(mocks.getSharedPyodide).not.toHaveBeenCalled();
    delete window.__h5pDisablePyodidePreload;
  });

  it('prepares a fresh worker instead of a shared interpreter for isolated tasks', async () => {
    new PythonQuestion({ pythonRunner: 'pyodide', advancedOptions: { isolatedExecution: true } }, 22);
    await window.requestIdleCallback.mock.calls[0][0]();
    expect(mocks.preparePyodideWorker).toHaveBeenCalledWith(
      expect.objectContaining({ isolatedExecution: true, packages: [] }),
    );
    expect(mocks.getSharedPyodide).not.toHaveBeenCalled();
    expect(mocks.precachePyodideAssets).not.toHaveBeenCalled();
  });

  it('starts Miniworlds package preloading immediately', async () => {
    const question = new PythonQuestion({
      pythonRunner: 'pyodide',
      pyodideOptions: {
        packages: ['miniworlds'],
      },
      advancedOptions: {},
    }, 12);

    expect(window.requestIdleCallback).not.toHaveBeenCalled();
    await question._earlyPyodidePreloadPromise;

    expect(mocks.getSharedPyodide).toHaveBeenCalledWith(
      expect.objectContaining({
        runner: 'pyodide',
        packages: ['miniworlds', 'numpy', 'pygame-ce', 'sqlite3'],
      }),
    );
    expect(mocks.loadMissingPyodidePackages).toHaveBeenCalledWith(
      { type: 'pyodide' },
      ['miniworlds', 'numpy', 'pygame-ce', 'sqlite3'],
      { packageUrls: {} },
    );
    expect(mocks.warmPyodidePackageImports).toHaveBeenCalledWith(
      { type: 'pyodide' },
      ['miniworlds', 'numpy', 'pygame-ce', 'sqlite3'],
    );
  });

  it('warms the shared interpreter for graphics packages even when isolation is requested', async () => {
    const question = new PythonQuestion({
      pythonRunner: 'pyodide', pyodideOptions: { packages: ['miniworlds'] },
      advancedOptions: { isolatedExecution: true },
    }, 23);
    await question._earlyPyodidePreloadPromise;
    expect(mocks.getSharedPyodide).toHaveBeenCalled();
    expect(mocks.preparePyodideWorker).not.toHaveBeenCalled();
  });

  it('falls back to setTimeout for early Pyodide preload when requestIdleCallback is unavailable', async () => {
    let preloadCallback;
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout').mockImplementation((callback) => {
      preloadCallback = callback;
      return 1;
    });

    window.requestIdleCallback = undefined;
    const question = new PythonQuestion({
      pythonRunner: 'pyodide',
      pyodideOptions: {
        packages: ['numpy'],
      },
      advancedOptions: { isolatedExecution: false },
    }, 9);

    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 200);

    await preloadCallback();

    expect(mocks.getSharedPyodide).toHaveBeenCalledWith(
      expect.objectContaining({ packages: ['numpy'] }),
    );

    setTimeoutSpy.mockRestore();
  });

  it('resolves bundled library assets from the loaded script URL with fallback to H5P file paths', () => {
    const question = new PythonQuestion({}, 10);
    const script = document.createElement('script');

    script.src = 'https://cdn.example.com/libraries/H5P.PythonQuestion-6.64/dist/h5p-python-question.js?v=123';
    document.head.appendChild(script);

    expect(question.getLoadedBundleBasePath()).toBe('https://cdn.example.com/libraries/H5P.PythonQuestion-6.64');
    expect(question.getLibraryAssetPath('/dist/h5p-python-question.css')).toBe(
      'https://cdn.example.com/libraries/H5P.PythonQuestion-6.64/dist/h5p-python-question.css',
    );

    script.remove();
    expect(question.getLoadedBundleBasePath()).toBe('');
    expect(question.getLibraryAssetPath('dist/h5p-python-question.css')).toBe(
      '/libraries/H5P.PythonQuestion-6.64/dist/h5p-python-question.css',
    );
  });

  it('suppresses output popups in IDE-only mode regardless of assignment defaults', () => {
    const question = new PythonQuestion({
      pythonRunner: 'pyodide',
      advancedOptions: {
        disableOutputPopups: false,
      },
    }, 11);

    question.contentType = 'ide_only';

    expect(question.getRuntimeOptions()).toEqual(expect.objectContaining({
      runner: 'pyodide',
      disableOutputPopups: true,
    }));
  });
});

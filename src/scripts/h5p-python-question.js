import PythonCodeContainer from './container/container-python';
import PythonManualRuntime from './runtime/runtime-manual-python';
import PythonTestRuntime from './runtime/runtime-test-python';
import {
  buildPythonCodeContainerOptions,
  buildPythonRuntimeOptions,
  getPyodidePackageEntriesFromParams,
  normalizePythonQuestionConfig,
} from './services/python-question-config';
import { PYTHON_MICROPIP_PACKAGES, PYTHON_WORKER_EXCLUDED_PACKAGES } from './services/python-package-utils';
import { createPythonL10n } from './services/python-l10n';
import {
  getSharedPyodide,
  precachePyodideAssets,
  warmPyodidePackageImports,
} from './runtime/services/pyodide-runtime-service';
import { loadMissingPyodidePackages } from './runtime/services/pyodide-package-service';
import { logPythonDiagnostic } from './services/python-diagnostics';
import { isPyodidePreloadEnabled } from './runtime/services/pyodide-preload-policy';
import { preparePyodideWorker } from './runtime/services/pyodide-worker-preload';

const IMMEDIATE_PYODIDE_PRELOAD_PACKAGES = Object.freeze([
  'pygame-ce',
  ...PYTHON_MICROPIP_PACKAGES,
]);

export default class PythonQuestion extends H5P.CodeQuestion {
  /**
   * @class
   * @param {object} params Parameters passed by the editor.
   * @param {number} contentId Content's id.
   * @param {object} [extras] Saved state, metadata, etc.
   */
  constructor(params, contentId, extras = {}) {
    super(params, contentId, extras);

    const sharedL10n = this.l10n;
    this.pythonConfig = normalizePythonQuestionConfig(this.params);

    this.runtimeL10n = createPythonL10n();
    this.l10n = createPythonL10n({}, sharedL10n);

    // Recreate code tester so it also uses the updated localization chain.
    // Multiple choice uses CodeQuestion's built-in evaluator instead.
    this.codeTester = this.gradingMethod && !this.isCodeQuestionMultipleChoice() && !this.isCodeQuestionAnswerForm()
      ? this.getCodeTesterFactory().create()
      : this.codeTester;

    // The recreated tester needs the per-test-case xAPI hook and the persisted
    // test results again (wired onto the original tester in super()). Guarded
    // because hosts may still serve an older cached CodeQuestion dependency.
    if (typeof this.wireCodeTester === 'function') {
      this.wireCodeTester(this.codeTester);
    }

    this.pythonRunner = this.pythonConfig.runner;
    this.scheduleEarlyPyodidePreload();
  }

  /**
   * Checks whether the inherited CodeQuestion is configured for multiple choice.
   * Some H5P hosts may still serve an older cached CodeQuestion dependency that
   * does not expose isMultipleChoiceQuestion yet.
   * @returns {boolean} True if multiple choice grading is configured.
   */
  isCodeQuestionMultipleChoice() {
    if (typeof this.isMultipleChoiceQuestion === 'function') {
      return this.isMultipleChoiceQuestion();
    }

    return this.gradingMethod === 'multipleChoice';
  }

  /**
   * Checks whether the inherited CodeQuestion grades through a form (matching,
   * short answer, sorting, ...) instead of running code. Older cached
   * CodeQuestion dependencies do not expose isAnswerFormQuestion yet.
   * @returns {boolean} True if no code tester is needed.
   */
  isCodeQuestionAnswerForm() {
    return typeof this.isAnswerFormQuestion === 'function' && this.isAnswerFormQuestion();
  }

  /**
   * Starts Pyodide package preparation as soon as the content is constructed.
   * Runtime instances are created lazily on Run, so this is the earliest point
   * where configured package metadata is available during learner reading time.
   * @returns {void}
   */
  scheduleEarlyPyodidePreload() {
    if (
      !isPyodidePreloadEnabled() || this.pythonConfig.runner !== 'pyodide' ||
      this._earlyPyodidePreloadScheduled ||
      !Array.isArray(this.pythonConfig.packages)
    ) {
      return;
    }

    this._earlyPyodidePreloadScheduled = true;
    const options = buildPythonRuntimeOptions(this.pythonConfig, this.runtimeL10n);
    const packages = [...this.pythonConfig.packages];
    const isolated = options.isolatedExecution !== false
      && !packages.some((name) => PYTHON_WORKER_EXCLUDED_PACKAGES.includes(name));

    if (!isolated) precachePyodideAssets(options, packages).catch(() => {
      // Opportunistic preload; normal Run path reports actionable failures.
    });

    const preload = async () => {
      if (isolated) {
        preparePyodideWorker(options);
        return;
      }
      try {
        // Background preparation must not replace the IO handlers of a
        // learner program that is already running in another question.
        const pyodide = await getSharedPyodide(options);
        await loadMissingPyodidePackages(pyodide, packages, {
          packageUrls: options.packageUrls,
        });
        await warmPyodidePackageImports(pyodide, packages);
      }
      catch (error) {
        logPythonDiagnostic(options, 'Unable to preload the configured Pyodide packages', error);
      }
    };

    if (this.shouldStartPyodidePreloadImmediately(packages)) {
      this._earlyPyodidePreloadPromise = preload();
      return;
    }

    if (typeof window?.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => {
        this._earlyPyodidePreloadPromise = preload();
        return this._earlyPyodidePreloadPromise;
      }, { timeout: 2000 });
      return;
    }

    window.setTimeout(() => {
      this._earlyPyodidePreloadPromise = preload();
      return this._earlyPyodidePreloadPromise;
    }, 200);
  }

  /**
   * Indicates whether package preloading should start immediately.
   * Miniworlds and pygame-ce have the largest first-run cost, so H5P pages
   * should spend learner reading time on those downloads/installs right away.
   * @param {string[]} packages - Normalized Pyodide package names.
   * @returns {boolean} True if preload should start immediately.
   */
  shouldStartPyodidePreloadImmediately(packages = this.pythonConfig.packages) {
    if (!Array.isArray(packages)) {
      return false;
    }

    return packages.some((packageName) => (
      IMMEDIATE_PYODIDE_PRELOAD_PACKAGES.includes(String(packageName || '').trim())
    ));
  }

  /**
   * Returns the raw Pyodide package entries from semantics params.
   * @returns {Array<*>} Raw package entries.
   */
  getPyodidePackageEntries() {
    return getPyodidePackageEntriesFromParams(this.params);
  }

  /**
   * Returns normalized Pyodide package names.
   * @returns {string[]} Unique package names.
   */
  getPyodidePackages() {
    return [...this.pythonConfig.packages];
  }

  /**
   * Returns a normalized boolean advanced option.
   * @param {string} optionName - Advanced option key.
   * @returns {boolean} True if the option is enabled.
   */
  getAdvancedOption(optionName) {
    return this.pythonConfig.advancedOptions?.[optionName] === true;
  }

  /**
   * Indicates whether runtime output popups should be disabled.
   * @returns {boolean} True if popups should be suppressed.
   */
  shouldDisableOutputPopups() {
    return this.getAdvancedOption('disableOutputPopups');
  }

  /**
   * Indicates whether learner image uploads are enabled.
   * @returns {boolean} True if image uploads are enabled.
   */
  shouldEnableImageUploads() {
    const editorEnabled = this.params?.editorSettings?.options?.enableImageUploads;
    return editorEnabled === true || this.getAdvancedOption('enableImageUploads');
  }

  /**
   * Indicates whether learner sound uploads are enabled.
   * @returns {boolean} True if sound uploads are enabled.
   */
  shouldEnableSoundUploads() {
    const editorEnabled = this.params?.editorSettings?.options?.enableSoundUploads;
    return editorEnabled === true || this.getAdvancedOption('enableSoundUploads');
  }

  /**
   * Indicates whether the shared save/load buttons should be shown.
   * @returns {boolean} True if save/load buttons should be shown.
   */
  shouldEnableSaveLoadButtons() {
    return this.getAdvancedOption('enableSaveLoadButtons');
  }

  /**
   * Indicates whether the Python Tutor visualization button should be shown.
   * @returns {boolean} True if the Python Tutor button should be shown.
   */
  shouldEnablePythonTutor() {
    return this.getAdvancedOption('enablePythonTutor');
  }

  /**
   * Returns normalized container options for a specific editor instance.
   * When contentParams is null (main assignment editor), reads from editorSettings.
   * When contentParams is a content item, reads per-item sourceFiles/allowAddingFiles.
   * @param {object|null} [contentParams] - Per-editor content item params, or null for main editor.
   * @returns {object} Container options.
   */
  getCodeContainerOptions(contentParams = null) {
    // For the main assignment editor contentParams is null → use editorSettings.
    // For content-part editors contentParams is the content item object.
    const editorParams = contentParams !== null
      ? {
        ...(contentParams || {}),
        ...(contentParams?.options || {}),
      }
      : {
        // Prefer nested editorSettings.options; keep top-level fallbacks for old content.
        sourceFiles: Array.isArray(this.params.editorSettings?.options?.sourceFiles)
          ? this.params.editorSettings.options.sourceFiles
          : (Array.isArray(this.params.editorSettings?.sourceFiles)
            ? this.params.editorSettings.sourceFiles
            : this.params.pyodideOptions?.sourceFiles),
        allowAddingFiles: this.params.editorSettings?.options?.allowAddingFiles ?? this.params.editorSettings?.allowAddingFiles,
        editorMode: this.params.editorSettings?.options?.editorMode ?? this.params.editorSettings?.editorMode,
        enableImageUploads: this.params.editorSettings?.options?.enableImageUploads,
        defaultImages: this.params.editorSettings?.options?.defaultImages,
        enableSoundUploads: this.params.editorSettings?.options?.enableSoundUploads,
        blocklyCategories: this.params.editorSettings?.blocklyCategories,
        blocklyWorkspaceState: this.params.editorSettings?.options?.blocklyWorkspaceState ?? this.params.editorSettings?.blocklyWorkspaceState,
      };

    return buildPythonCodeContainerOptions(
      super.getCodeContainerOptions(contentParams),
      this.pythonConfig,
      editorParams,
    );
  }

  /**
   * Renders the assignment editor and, when authored, attaches the target
   * image next to the learner's drawing surface.
   * @param {HTMLElement} contentPartsDiv - Content parts wrapper.
   * @returns {void}
   */
  renderCodeContainer(contentPartsDiv) {
    super.renderCodeContainer(contentPartsDiv);
    this.renderTargetImagePreview();
  }

  /**
   * Attaches the authored target image to the canvas page of the assignment
   * editor, so learners see the goal next to their own drawing while the
   * program runs. Falls back to a panel above the editor when the container
   * does not expose a canvas page.
   * @returns {void}
   */
  renderTargetImagePreview() {
    const targetImage = this.params?.editorSettings?.targetImage;
    if (!targetImage?.path || !this.codeContainer) {
      return;
    }

    const figure = document.createElement('figure');
    figure.className = 'python-target-image';

    const img = document.createElement('img');
    img.src = H5P.getPath(targetImage.path, this.contentId);
    img.alt = this.getTargetImageCaption();
    figure.append(img);

    const caption = document.createElement('figcaption');
    caption.textContent = this.getTargetImageCaption();
    figure.append(caption);

    const canvasPage = this.codeContainer.getPageManager?.()?.getPage?.('canvas');
    if (canvasPage) {
      canvasPage.prepend(figure);
      return;
    }

    this.codeContainerParent?.prepend?.(figure);
  }

  /**
   * Returns the caption for the target image: the authored caption or the
   * localized default label.
   * @returns {string} Caption text.
   */
  getTargetImageCaption() {
    const caption = String(this.params?.editorSettings?.targetImageCaption || '').trim();
    return caption || this.l10n.pythonTargetImageLabel;
  }

  getLoadedBundleBasePath() {
    const bundleScript = Array.from(document.querySelectorAll('script[src]')).find((script) => (
      /\/libraries\/H5P\.PythonQuestion-[^/]+\/dist\/h5p-python-question\.js(?:\?.*)?$/i.test(script.src)
    ));

    return bundleScript?.src
      ? bundleScript.src.replace(/\/dist\/h5p-python-question\.js(?:\?.*)?$/i, '')
      : '';
  }

  getLibraryAssetPath(relativePath) {
    const bundleBasePath = this.getLoadedBundleBasePath();

    if (bundleBasePath) {
      return `${bundleBasePath}/${String(relativePath || '').replace(/^\/+/, '')}`;
    }

    return this.getLibraryFilePath(relativePath);
  }

  /**
   * Returns normalized runtime options for Python runtimes.
   * @returns {object} Runtime options.
   */
  getRuntimeOptions() {
    const options = buildPythonRuntimeOptions(this.pythonConfig, this.runtimeL10n);

    if (this.contentType === 'ide_only') {
      return {
        ...options,
        // A game loop is expected to keep running in IDE mode. Authors can
        // still configure a limit explicitly for individual assignments.
        disableOutputPopups: true,
      };
    }

    return options;
  }

  getCodingLanguage() {
    return 'python';
  }

  getTestRuntimeClass() {
    return PythonTestRuntime;
  }

  getCodeTesterFactoryClass() {
    return H5P.CodeTesterFactory;
  }

  getManualRuntimeClass() {
    return PythonManualRuntime;
  }

  getContainerClass() {
    return PythonCodeContainer;
  }
}

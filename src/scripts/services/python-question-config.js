import { normalizePythonExecutionLimit } from './python-execution-limit';
import { getSiteLibraryUrls } from './python-site-library-urls';
import {
  getPythonPackageUrlMap,
  normalizePythonPackageEntries,
} from './python-package-utils';
import {
  getPythonPackageSetPackages,
  normalizePythonPackageSetName,
} from './python-package-sets';
import {
  decodeHtmlCode,
  getExternalLibraryUrl as getExternalLibraryUrlShared,
  normalizeEditorMode,
  parseExternalLibraryUrlsYaml,
} from '@libcodetools/scripts/services/code-question-config';

export { normalizePythonExecutionLimit };

export { decodeHtmlCode, parseExternalLibraryUrlsYaml };

/**
 * Resolves one external library URL. Settings of the task (YAML, advanced
 * options, Pyodide options for the Pyodide URL) win over the site-wide value.
 * @param {object} yamlUrls - URLs parsed from the externalLibraryUrls YAML field.
 * @param {object} advancedOptions - Raw advanced options.
 * @param {object} pyodideOptions - Raw Pyodide advanced options.
 * @param {string} optionName - Name of the URL option to resolve.
 * @param {object} siteUrls - Site-wide URL overrides.
 * @returns {string} Resolved URL, or an empty string if not configured.
 */
function getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, optionName, siteUrls) {
  return getExternalLibraryUrlShared({
    yamlUrls,
    advancedOptions,
    fallbackOptions: optionName === 'pyodideCdnUrl' ? pyodideOptions : {},
    optionName,
  }) || siteUrls[optionName] || '';
}

/**
 * Normalizes one additional Python module file name.
 * @param {string} [fileName] - Raw file name.
 * @param {number} [index] - Entry index used for fallbacks.
 * @returns {string} Sanitized Python module file name.
 */
export function normalizePythonSourceFileName(fileName = '', index = 0) {
  const fallbackBaseName = `module_${index + 1}`;
  const lastSegment = String(fileName || '')
    .split(/[\\/]/)
    .pop()
    ?.trim() || '';
  const baseName = lastSegment.replace(/\.py$/i, '');
  const normalizedBaseName = baseName
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^([^A-Za-z_]+)/, '')
    .replace(/^_+/, '')
    .replace(/_+/g, '_')
    .replace(/^$/, fallbackBaseName)
    .replace(/^main$/, fallbackBaseName);

  return `${normalizedBaseName}.py`;
}

/**
 * Normalizes all configured additional Python source files.
 * @param {Array<*>} [entries] - Raw source file entries from semantics.
 * @returns {Array<{name: string, code: string, visible: boolean, editable: boolean}>} Normalized source files.
 */
export function normalizePythonSourceFiles(entries = []) {
  const files = [];
  const usedNames = new Set(['main.py']);

  (Array.isArray(entries) ? entries : []).forEach((entry, index) => {
    const rawCode = decodeHtmlCode(entry?.code || '');
    const rawName = String(entry?.fileName || entry?.name || '').trim();

    if (!rawName && !rawCode.trim()) {
      return;
    }

    let candidate = normalizePythonSourceFileName(rawName, index);
    let suffix = 2;

    while (usedNames.has(candidate)) {
      const baseName = candidate.replace(/\.py$/i, '');
      candidate = `${baseName}_${suffix}.py`;
      suffix += 1;
    }

    usedNames.add(candidate);

    const visible = entry?.visibleToLearner !== false;
    files.push({
      name: candidate,
      code: rawCode,
      visible,
      editable: visible && entry?.learnerEditable !== false,
      blocklyWorkspaceState: entry?.blocklyWorkspaceState || entry?.workspaceState || null,
    });
  });

  return files;
}

/**
 * Normalizes one default image file name.
 * @param {string} [fileName] - Author-provided file name.
 * @param {string} [fallbackPath] - Asset path used to derive an extension fallback.
 * @param {number} [index] - Entry index used for generated names.
 * @returns {string} Normalized image file name.
 */
export function normalizePythonDefaultImageFileName(fileName = '', fallbackPath = '', index = 0) {
  const fallbackBaseName = `image_${index + 1}`;
  const pathSegment = String(fallbackPath || '').split('/').pop() || '';
  const pathExtensionMatch = pathSegment.match(/\.[A-Za-z0-9]+$/);
  const pathExtension = pathExtensionMatch ? pathExtensionMatch[0].toLowerCase() : '.png';

  const rawName = String(fileName || '').trim();
  const lastSegment = rawName.split(/[\\/]/).pop()?.trim() || '';
  const hasExtension = /\.[A-Za-z0-9]+$/.test(lastSegment);
  const baseName = (hasExtension ? lastSegment.replace(/\.[A-Za-z0-9]+$/, '') : lastSegment)
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/^_+/, '')
    .replace(/_+/g, '_')
    .replace(/^$/, fallbackBaseName);
  const extension = hasExtension
    ? (lastSegment.match(/\.[A-Za-z0-9]+$/)?.[0] || pathExtension).toLowerCase()
    : pathExtension;

  return `${baseName}${extension}`;
}

/**
 * Normalizes author-configured default image assets.
 * @param {Array<*>} [entries] - Raw default image entries from semantics.
 * @returns {Array<{path: string, fileName: string}>} Normalized default image entries.
 */
export function normalizePythonDefaultImages(entries = []) {
  const images = [];
  const usedNames = new Set();

  (Array.isArray(entries) ? entries : []).forEach((entry, index) => {
    const path = String(entry?.image?.path || entry?.path || '').trim();

    if (!path) {
      return;
    }

    let fileName = normalizePythonDefaultImageFileName(entry?.fileName || entry?.name || '', path, index);
    let suffix = 2;

    while (usedNames.has(fileName)) {
      const extension = fileName.match(/\.[A-Za-z0-9]+$/)?.[0] || '.png';
      const baseName = fileName.replace(/\.[A-Za-z0-9]+$/, '');
      fileName = `${baseName}_${suffix}${extension}`;
      suffix += 1;
    }

    usedNames.add(fileName);
    images.push({ path, fileName });
  });

  return images;
}

/**
 * Resolves the raw Pyodide package entries from semantics params.
 * @param {object} [params] - PythonQuestion params.
 * @returns {Array<*>} Raw package entries.
 */
export function getPyodidePackageEntriesFromParams(params = {}) {
  if (Array.isArray(params.pyodideOptions)) {
    return params.pyodideOptions;
  }

  return params.pyodideOptions?.packages || [];
}

/**
 * Resolves additional Python source files from semantics params.
 * Checks pyodideOptions.sourceFiles (legacy) first, then editorSettings.sourceFiles.
 * @param {object} [params] - PythonQuestion params.
 * @returns {Array<*>} Raw source file entries.
 */
export function getPyodideSourceFileEntriesFromParams(params = {}) {
  if (Array.isArray(params?.pyodideOptions?.sourceFiles)) {
    return params.pyodideOptions.sourceFiles;
  }

  if (Array.isArray(params?.editorSettings?.options?.sourceFiles)) {
    return params.editorSettings.options.sourceFiles;
  }

  return Array.isArray(params?.editorSettings?.sourceFiles)
    ? params.editorSettings.sourceFiles
    : [];
}

/**
 * Normalizes the selected Python runtime.
 * @param {string} [runner] - Raw runner value.
 * @returns {'skulpt'|'pyodide'} Supported runner identifier.
 */
export function normalizePythonRunner(runner) {
  return runner === 'pyodide' ? 'pyodide' : 'skulpt';
}

/**
 * Normalizes advanced runtime options from semantics.
 * @param {object} [advancedOptions] - Raw advanced options.
 * @param {object} [pyodideOptions] - Raw Pyodide advanced options.
 * @returns {{disableOutputPopups: boolean, enableImageUploads: boolean, enableSoundUploads: boolean, enableSaveLoadButtons: boolean, enablePythonTutor: boolean, enableDiagnosticLogs: boolean, enableRuffDiagnostics: boolean, enablePyreflyDiagnostics: boolean, executionLimit: number}} Normalized options.
 */
export function normalizePythonAdvancedOptions(advancedOptions = {}, pyodideOptions = {}) {
  const yamlUrls = parseExternalLibraryUrlsYaml(advancedOptions?.externalLibraryUrls);
  const siteUrls = getSiteLibraryUrls();

  return {
    // Worker isolation is the default; it can only be disabled explicitly.
    isolatedExecution: advancedOptions?.isolatedExecution !== false,
    showConsole: advancedOptions?.showConsole !== false,
    disableOutputPopups: advancedOptions?.disableOutputPopups === true,
    enableImageUploads: advancedOptions?.enableImageUploads === true,
    enableSoundUploads: advancedOptions?.enableSoundUploads === true,
    enableSaveLoadButtons: advancedOptions?.enableSaveLoadButtons !== false,
    enablePythonTutor: advancedOptions?.enablePythonTutor === true,
    enableDiagnosticLogs: advancedOptions?.enableDiagnosticLogs === true,
    enableRuffDiagnostics: advancedOptions?.enableRuffDiagnostics !== false,
    enablePyreflyDiagnostics: advancedOptions?.enablePyreflyDiagnostics === true,
    blocklyCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'blocklyCdnUrl', siteUrls),
    codeMirrorCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'codeMirrorCdnUrl', siteUrls),
    markdownCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'markdownCdnUrl', siteUrls),
    mermaidCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'mermaidCdnUrl', siteUrls),
    fontAwesomeCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'fontAwesomeCdnUrl', siteUrls),
    sweetAlertCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'sweetAlertCdnUrl', siteUrls),
    jsZipCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'jsZipCdnUrl', siteUrls),
    p5CdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'p5CdnUrl', siteUrls),
    skulptCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'skulptCdnUrl', siteUrls),
    sqlJsUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'sqlJsUrl', siteUrls),
    pyodideCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'pyodideCdnUrl', siteUrls),
    ruffCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'ruffCdnUrl', siteUrls),
    pyreflyCdnUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'pyreflyCdnUrl', siteUrls),
    pyreflyWasmUrl: getExternalLibraryUrl(yamlUrls, advancedOptions, pyodideOptions, 'pyreflyWasmUrl', siteUrls),
    executionLimit: normalizePythonExecutionLimit(advancedOptions?.execLimit),
  };
}

/**
 * Builds a stable, normalized PythonQuestion configuration snapshot.
 * Per-editor fields (sourceFiles, allowAddingFiles) are NOT included here;
 * they are resolved per-container via buildPythonCodeContainerOptions.
 * @param {object} [params] - Raw PythonQuestion params.
 * @returns {{runner: 'skulpt'|'pyodide', packageSet: string, pyodidePackageEntries: Array<*>, packages: string[], advancedOptions: {disableOutputPopups: boolean, enableImageUploads: boolean, enableSoundUploads: boolean, enableSaveLoadButtons: boolean, enablePythonTutor: boolean, enableDiagnosticLogs: boolean, executionLimit: number}}} Normalized config.
 */
export function normalizePythonQuestionConfig(params = {}) {
  const runner = normalizePythonRunner(params.pythonRunner);
  const pyodidePackageEntries = getPyodidePackageEntriesFromParams(params);
  const packageSet = normalizePythonPackageSetName(params.pyodideOptions?.packageSet);

  return {
    runner,
    packageSet,
    pyodidePackageEntries,
    // The curated set expands into the same normalized list as explicit entries,
    // so loading, precache, preload and worker eligibility treat them equally.
    packages: normalizePythonPackageEntries([
      ...getPythonPackageSetPackages(packageSet),
      ...pyodidePackageEntries,
    ]),
    packageUrls: getPythonPackageUrlMap(pyodidePackageEntries, params.pyodideOptions?.packageUrls),
    advancedOptions: normalizePythonAdvancedOptions(params.advancedOptions, params.pyodideOptions),
  };
}

/**
 * Normalizes the selected editor mode for a task.
 * @param {string} [mode] - Raw value from semantics ('code' | 'blocks' | 'both').
 * @returns {'code'|'blocks'|'both'} Validated editor mode.
 */
export function normalizePythonEditorMode(mode) {
  return normalizeEditorMode(mode, ['code', 'blocks', 'both', 'fill-blanks']);
}

/**
 * Merges normalized Python options into container options for one editor instance.
 * @param {*} parentOptions - Parent container options.
 * @param {object} config - Normalized PythonQuestion config (global/runner-level).
 * @param {object} [editorParams] - Per-editor raw params (editorSettings or a content item).
 * @returns {object} Final container options.
 */
export function buildPythonCodeContainerOptions(parentOptions, config, editorParams = {}) {
  const baseOptions = (!Array.isArray(parentOptions) && typeof parentOptions === 'object' && parentOptions !== null)
    ? { ...parentOptions }
    : {};

  const rawSourceFiles = Array.isArray(editorParams?.sourceFiles) ? editorParams.sourceFiles : [];
  const rawDefaultImages = Array.isArray(editorParams?.defaultImages) ? editorParams.defaultImages : [];

  return {
    ...baseOptions,
    hasConsole: config?.advancedOptions?.showConsole !== false,
    consoleBelowCanvas: config?.advancedOptions?.showConsole !== false,
    pythonPackages: Array.isArray(config?.packages) ? [...config.packages] : [],
    enableImageUploads: editorParams?.enableImageUploads === true || config?.advancedOptions?.enableImageUploads === true,
    enableSoundUploads: editorParams?.enableSoundUploads === true || config?.advancedOptions?.enableSoundUploads === true,
    showSaveLoadButtons: config?.advancedOptions?.enableSaveLoadButtons !== false,
    enablePythonTutor: config?.advancedOptions?.enablePythonTutor === true,
    enableDiagnosticLogs: config?.advancedOptions?.enableDiagnosticLogs === true,
    enableRuffDiagnostics: config?.advancedOptions?.enableRuffDiagnostics !== false,
    enablePyreflyDiagnostics: config?.advancedOptions?.enablePyreflyDiagnostics === true,
    projectStorageEnabled: config?.runner === 'pyodide',
    entryFileName: 'main.py',
    allowAddingFiles: config?.runner === 'pyodide' && editorParams?.allowAddingFiles === true,
    sourceFiles: config?.runner === 'pyodide' ? normalizePythonSourceFiles(rawSourceFiles) : [],
    defaultImages: normalizePythonDefaultImages(rawDefaultImages),
    downloadFilename: 'main.py',
    projectDownloadFilename: 'python-project.zip',
    projectBundleType: 'h5p-python-question-project',
    indentUnit: 4,
    tabSize: 4,
    editorMode: normalizePythonEditorMode(editorParams?.editorMode),
    blocklyCategories: editorParams?.blocklyCategories || null,
    blocklyWorkspaceState: editorParams?.blocklyWorkspaceState || null,
    blocklyPackages: config?.runner === 'pyodide' && Array.isArray(config?.packages) ? [...config.packages] : [],
    blocklyCdnUrl: config?.advancedOptions?.blocklyCdnUrl || '',
    codeMirrorCdnUrl: config?.advancedOptions?.codeMirrorCdnUrl || '',
    markdownCdnUrl: config?.advancedOptions?.markdownCdnUrl || '',
    mermaidCdnUrl: config?.advancedOptions?.mermaidCdnUrl || '',
    fontAwesomeCdnUrl: config?.advancedOptions?.fontAwesomeCdnUrl || '',
    sweetAlertCdnUrl: config?.advancedOptions?.sweetAlertCdnUrl || '',
    jsZipCdnUrl: config?.advancedOptions?.jsZipCdnUrl || '',
    ruffCdnUrl: config?.advancedOptions?.ruffCdnUrl || '',
    pyreflyCdnUrl: config?.advancedOptions?.pyreflyCdnUrl || '',
    pyreflyWasmUrl: config?.advancedOptions?.pyreflyWasmUrl || '',
  };
}

/**
 * Builds normalized runtime options for Python runtimes.
 * @param {object} config - Normalized PythonQuestion config.
 * @param {object} runtimeL10n - Runtime localization object.
 * @returns {{runner: 'skulpt'|'pyodide', l10n: object, packages: string[], disableOutputPopups: boolean, executionLimit: number}} Final runtime options.
 */
export function buildPythonRuntimeOptions(config, runtimeL10n) {
  return {
    runner: config?.runner || 'skulpt',
    isolatedExecution: config?.advancedOptions?.isolatedExecution !== false,
    l10n: runtimeL10n,
    packages: [...(config?.packages || [])],
    packageUrls: { ...(config?.packageUrls || {}) },
    disableOutputPopups: config?.advancedOptions?.disableOutputPopups === true,
    enableDiagnosticLogs: config?.advancedOptions?.enableDiagnosticLogs === true,
    blocklyCdnUrl: config?.advancedOptions?.blocklyCdnUrl || '',
    codeMirrorCdnUrl: config?.advancedOptions?.codeMirrorCdnUrl || '',
    fontAwesomeCdnUrl: config?.advancedOptions?.fontAwesomeCdnUrl || '',
    sweetAlertCdnUrl: config?.advancedOptions?.sweetAlertCdnUrl || '',
    p5CdnUrl: config?.advancedOptions?.p5CdnUrl || '',
    skulptCdnUrl: config?.advancedOptions?.skulptCdnUrl || '',
    sqlJsUrl: config?.advancedOptions?.sqlJsUrl || '',
    pyodideCdnUrl: config?.advancedOptions?.pyodideCdnUrl || '',
    executionLimit: config?.advancedOptions?.executionLimit || 0,
    projectStorageEnabled: config?.runner === 'pyodide',
  };
}

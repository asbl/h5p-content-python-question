import libraryJson from '../../../../library.json';
import { normalizePythonPackageEntries, PYTHON_MINIWORLDS_PACKAGES } from '../../services/python-package-utils';

const WHEEL_FILENAME = 'miniworlds-4.4.0.7-py3-none-any.whl';

/**
 * Wheel URL relative to the executing bundle. Webpack resolves this against
 * the script that loaded the bundle, which is wrong when Moodle serves the
 * library scripts concatenated from its cached-assets folder.
 */
const SCRIPT_RELATIVE_WHEEL_URL = new URL(
  '../assets/miniworlds-4.4.0.7-py3-none-any.whl',
  import.meta.url,
).href;

/**
 * Marker stored in packageUrls for the wheel shipped with this library. It is
 * replaced by an emfs: path before micropip ever sees it.
 */
export const BUNDLED_MINIWORLDS_WHEEL_URL = SCRIPT_RELATIVE_WHEEL_URL;

const WHEEL_PATH = `/tmp/${WHEEL_FILENAME}`;

/**
 * Returns the URL of the wheel shipped in this library's dist folder. Prefers
 * the H5P library path, so the wheel is found even when the bundle itself was
 * loaded from an aggregated cache URL.
 * @returns {string} Absolute wheel URL.
 */
export function getBundledMiniworldsWheelUrl() {
  const h5p = typeof H5P !== 'undefined' ? H5P : globalThis.H5P;
  if (typeof h5p?.getLibraryPath === 'function') {
    try {
      const library = `H5P.PythonQuestion-${libraryJson.majorVersion}.${libraryJson.minorVersion}`;
      const libraryPath = h5p.getLibraryPath(library);
      if (libraryPath) {
        const base = typeof document !== 'undefined' ? document.baseURI : undefined;
        return new URL(`${String(libraryPath).replace(/\/$/, '')}/dist/${WHEEL_FILENAME}.txt`, base).href;
      }
    }
    catch (_) {
      // Fall back to the script-relative URL below.
    }
  }
  return SCRIPT_RELATIVE_WHEEL_URL;
}

/**
 * Fetches the wheel from the first URL that answers successfully.
 * @param {string[]} urls - Candidate URLs in order of preference.
 * @returns {Promise<Uint8Array>} Wheel bytes.
 */
async function fetchWheel(urls) {
  let lastStatus = 0;
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (response.ok) {
        return new Uint8Array(await response.arrayBuffer());
      }
      lastStatus = response.status;
    }
    catch (_) {
      lastStatus = lastStatus || 'network error';
    }
  }
  throw new Error(`Could not load bundled Miniworlds wheel (${lastStatus}).`);
}

/**
 * Stages the bundled Miniworlds wheel in the Pyodide file system when a
 * Miniworlds package is requested, and points micropip at the staged copy.
 * @param {object} pyodide - Pyodide instance.
 * @param {object} options - Runner options; packageUrls is updated in place.
 * @param {string[]} [packages] - Additionally requested packages.
 * @returns {Promise<void>} Resolves once the wheel is staged.
 */
export async function installBundledMiniworldsWheel(pyodide, options, packages = []) {
  const requested = normalizePythonPackageEntries([...(options.packages || []), ...packages]);
  if (!requested.some((packageName) => PYTHON_MINIWORLDS_PACKAGES.includes(packageName))) {
    return;
  }

  if (!pyodide?.FS?.writeFile || options.packageUrls?.miniworlds !== BUNDLED_MINIWORLDS_WHEEL_URL) {
    return;
  }

  if (!pyodide.FS.analyzePath?.(WHEEL_PATH)?.exists) {
    const urls = [...new Set([getBundledMiniworldsWheelUrl(), SCRIPT_RELATIVE_WHEEL_URL])];
    pyodide.FS.writeFile(WHEEL_PATH, await fetchWheel(urls));
  }

  options.packageUrls.miniworlds = `emfs:${WHEEL_PATH}`;
}

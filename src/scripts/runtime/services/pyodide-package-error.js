import { tPython } from '../../services/python-l10n';

// micropip may parse an HTTP error page as a wheel. Probe only after a
// failed install, so successful runs need no extra request.
export async function diagnoseWheelError(error, packages, urls = {}, l10n = {}) {
  if (!/BadZipFile|not a zip file/i.test(String(error))) return error;

  for (const name of packages) {
    const url = urls[name];
    if (!url || !/^(https?:|\/|\.\.?\/)/i.test(url)) continue;
    let response;
    try {
      response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(3000) });
    }
    catch {
      continue;
    }
    if (response.status === 404 || response.status === 410) {
      return new Error(tPython(l10n, 'pyodidePackageUnavailable', {
        package: name, status: response.status,
      }), { cause: error });
    }
  }
  return error;
}

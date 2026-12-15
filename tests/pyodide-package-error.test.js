import { afterEach, describe, expect, it, vi } from 'vitest';
import { diagnoseWheelError } from '../src/scripts/runtime/services/pyodide-package-error';

describe('wheel installation diagnostics', () => {
  const urls = { miniworlds: '/course/miniworlds.whl?private=123' };
  const error = new Error('zipfile.BadZipFile: File is not a zip file');
  afterEach(() => vi.unstubAllGlobals());

  it('identifies a missing course wheel without exposing its URL', async () => {
    const fetch = vi.fn().mockResolvedValue({ status: 404 });
    vi.stubGlobal('fetch', fetch);
    const result = await diagnoseWheelError(error, ['miniworlds'], urls);
    expect(fetch).toHaveBeenCalledWith(urls.miniworlds, expect.objectContaining({ method: 'HEAD' }));
    expect(result.message).toMatch(/miniworlds.*HTTP 404/);
    expect(result.message).not.toContain('private');
    expect(result.cause).toBe(error);
  });

  it.each([200, 405])('keeps the original error for HTTP %i', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status }));
    expect(await diagnoseWheelError(error, ['miniworlds'], urls)).toBe(error);
  });

  it('does not probe unrelated exceptions', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const other = new Error('ModuleNotFoundError');
    expect(await diagnoseWheelError(other, ['miniworlds'], urls)).toBe(other);
    expect(fetch).not.toHaveBeenCalled();
  });
});

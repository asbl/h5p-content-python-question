import { afterEach, beforeEach, vi } from 'vitest';
import * as Blockly from 'blockly';
import { pythonGenerator } from 'blockly/python';
import { addExternalAssetIntegrity } from '@libcodetools/scripts/services/external-assets';

const missingTranslation = (key, library = '') => `[Missing translation ${library}:${key}]`;

class BaseCodeQuestion {
  constructor(params = {}, contentId, extras = {}) {
    this.params = params;
    this.contentId = contentId;
    this.extras = extras;
    this.gradingMethod = params.gradingSettings?.gradingMethod;
    this.l10n = { parentValue: 'parent' };
    this.libraryInfo = {
      versionedNameNoSpaces: 'H5P.PythonQuestion-6.64',
    };
  }

  getCodeTesterFactory() {
    return {
      create: vi.fn(() => ({ type: 'tester' })),
    };
  }

  getCodeContainerOptions() {
    return { fromParent: true };
  }

  getLibraryFilePath(filePath) {
    return `/libraries/${this.libraryInfo.versionedNameNoSpaces}/${filePath}`;
  }
}

globalThis.H5P = {
  t: vi.fn((key, _params, library) => missingTranslation(key, library)),
  createUUID: vi.fn(() => 'uuid'),
  CodeQuestion: BaseCodeQuestion,
  CodeTesterFactory: class {},
};

beforeEach(() => {
  vi.stubGlobal('Blockly', {
    ...Blockly,
    Python: pythonGenerator,
  });
});

afterEach(() => {
  globalThis.H5P.t.mockReset();
  globalThis.H5P.t.mockImplementation((key, _params, library) => missingTranslation(key, library));
  globalThis.H5P.createUUID.mockClear();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

/**
 * Registers a fake integrity value so tests can load scripts and stylesheets
 * from test URLs. Real runtime URLs are covered by the generated registry.
 * @param {string} url Test URL.
 * @returns {string} The registered URL.
 */
export function registerTestAsset(url) {
  addExternalAssetIntegrity({ [url]: `sha384-${btoa(url)}` });
  return url;
}

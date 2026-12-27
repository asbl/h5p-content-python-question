const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../../..');
const example = path.join(root, 'examples/miniworlds-basic');

// h5p-cli persists learner state on the server, even across browser contexts.
function run(name, variable, configure = () => {}) {
  const folder = fs.mkdtempSync(path.join(root, 'content/PythonSmoke'));
  try {
    const data = JSON.parse(fs.readFileSync(path.join(example, 'content.json'), 'utf8'));
    configure(data);
    fs.copyFileSync(path.join(example, 'h5p.json'), path.join(folder, 'h5p.json'));
    fs.writeFileSync(path.join(folder, 'content.json'), JSON.stringify(data));
    execFileSync('npm', ['run', 'test:browser:' + name], {
      stdio: 'inherit',
      env: { ...process.env, [variable]: path.basename(folder) },
    });
  }
  finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

function pyrefly(data) {
  data.advancedOptions.enablePyreflyDiagnostics = true;
  data.advancedOptions.enableRuffDiagnostics = false;
  data.pyodideOptions = [];
  data.contents[0].code = 'from helper import add\nprint(add(1, 2))';
  data.contents[0].sourceFiles = [{
    fileName: 'helper.py', visibleToLearner: true, learnerEditable: true,
    code: 'def add(a: int, b: int) -> int:\n    return a + b\n',
  }];
}

run('miniworlds', 'H5P_FOCUS_CONTENT_ID');
run('autocomplete', 'H5P_PYTHON_AUTOCOMPLETE_CONTENT_ID');
run('ruff-diagnostics', 'H5P_PYTHON_RUFF_CONTENT_ID');
run('pyrefly-diagnostics', 'H5P_PYTHON_PYREFLY_CONTENT_ID', pyrefly);
run('pyrefly-multifile', 'H5P_PYTHON_PYREFLY_MULTIFILE_CONTENT_ID', pyrefly);
run('function-tests', 'H5P_FUNCTION_TESTS_CONTENT_ID', (data) => {
  data.pyodideOptions = [];
  data.contentType = 'text_and_ide';
  data.contents = [];
  data.editorSettings.startingCode = 'from bisect import bisect_left\ndef binary_search(a, x):\n    i = bisect_left(a, x)\n    return i if i < len(a) and a[i] == x else -1\n';
  data.gradingSettings = {
    gradingMethod: 'functionTests', functionName: 'binary_search',
    testCases: [
      { arguments: ['[1, 3, 5, 7, 9]', '7'], expectedResult: '3' },
      { arguments: ['[]', '7'], expectedResult: '-1' },
      { arguments: ['[1]', '1'], expectedResult: '0' },
    ],
  };
});

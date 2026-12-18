// Runs the extension tests (test/suite) in a downloaded VS Code.
// Usage: node test/run-tests.js [--vscode insiders|stable|<version>]
const path = require('path');
const os = require('os');
const fs = require('fs');
const { runTests } = require('@vscode/test-electron');

const args = process.argv.slice(2);
const version = args.includes('--vscode') ? args[args.indexOf('--vscode') + 1] : 'stable';
const root = path.resolve(__dirname, '..');

(async () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powermode-tests-'));
    try {
        await runTests({
            version,
            cachePath: path.join(root, '.vscode-test'),
            extensionDevelopmentPath: root,
            extensionTestsPath: path.join(root, 'out', 'test', 'suite', 'index'),
            launchArgs: [
                '--disable-extensions', '--user-data-dir', userDataDir, '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust',
                // Electron's sandbox isn't available on CI's Linux runners
                ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []),
            ],
        });
    } catch (error) {
        console.error(`Extension tests failed on VS Code ${version}`);
        process.exitCode = 1;
    } finally {
        fs.rmSync(userDataDir, { recursive: true, force: true });
    }
})();

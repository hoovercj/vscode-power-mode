// Runs the extension tests inside VS Code (loaded by @vscode/test-electron as the extension tests entry point)
import * as path from 'path';
import * as fs from 'fs';

export async function run(): Promise<void> {
    // Mocha 12 exports the constructor as a property
    const mochaModule = require('mocha');
    const Mocha = mochaModule.Mocha || mochaModule.default || mochaModule;
    const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 20000 });

    for (const file of fs.readdirSync(__dirname).filter(file => file.endsWith('.test.js'))) {
        mocha.addFile(path.join(__dirname, file));
    }
    await mocha.loadFilesAsync();

    const failures = await new Promise<number>(resolve => mocha.run(resolve));
    if (failures > 0) {
        throw new Error(`${failures} test(s) failed`);
    }
}

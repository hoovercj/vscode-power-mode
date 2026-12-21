import * as assert from 'assert';
import * as vscode from 'vscode';
import { getChatEffectsCss } from '../../src/chat/chat-effects';
import { getThemeGlowColors } from '../../src/chat/theme-colors';
import { Presets } from '../../src/config/presets';
import { ThemeConfig } from '../../src/config/config';
import { CursorExploder } from '../../src/cursor-exploder/cursor-exploder';
import { PowermodeChangeTextDocumentEventData } from '../../src/plugin';

const EXTENSION_ID = 'hoovercj.vscode-power-mode';

/**
 * A WorkspaceConfiguration for the "powermode" section with the given settings, and the extension's defaults
 * (from package.json) for everything else, so CSS can be generated for any combination of settings
 */
function fakeConfig(settings: { [key: string]: unknown }): vscode.WorkspaceConfiguration {
    const real = vscode.workspace.getConfiguration('powermode');
    return {
        get: (key: string) => key in settings ? settings[key] : real.get(key),
        has: (key: string) => key in settings || real.has(key),
        inspect: (key: string) => ({ ...real.inspect(key), globalValue: settings[key] }),
        update: () => Promise.resolve(),
    } as unknown as vscode.WorkspaceConfiguration;
}

function assertValidCss(css: string, context: string) {
    // Embedded images are random base64, which can contain anything
    const withoutImages = css.replace(/data:[^"')\s]*/g, 'data:');
    assert.ok(!/undefined|NaN|\[object Object\]/.test(withoutImages), `${context}: CSS contains an invalid value`);
    let depth = 0;
    for (const char of css) {
        depth += char === '{' ? 1 : char === '}' ? -1 : 0;
        assert.ok(depth >= 0, `${context}: unbalanced braces`);
    }
    assert.strictEqual(depth, 0, `${context}: unbalanced braces`);
}

/** The ids of the themes that VS Code's built-in theme extension contributes, for the given theme files */
function builtInThemeIds(extensionId: string, files: RegExp): string[] {
    const themes: { id?: string, label: string, path: string }[] = vscode.extensions.getExtension(extensionId)?.packageJSON?.contributes?.themes ?? [];
    return themes.filter(theme => files.test(theme.path)).map(theme => theme.id ?? theme.label);
}

suite('Power Mode', () => {
    suiteSetup(async () => {
        const extension = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(extension, `${EXTENSION_ID} isn't installed`);
        await extension.activate();
    });

    test('activates and registers its commands', async () => {
        assert.ok(vscode.extensions.getExtension(EXTENSION_ID)!.isActive);
        const commands = await vscode.commands.getCommands(true);
        for (const command of ['powermode.enablePowerMode', 'powermode.disablePowerMode']) {
            assert.ok(commands.includes(command), `${command} isn't registered`);
        }
    });

    suite('editor explosions', () => {
        for (const maxExplosions of [0, 2]) {
            test(`maxExplosions: ${maxExplosions} shows at most ${maxExplosions} explosions`, async () => {
                const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: 'power mode' }));
                const exploder = new CursorExploder(Presets.particles);
                exploder.onDidChangeConfiguration(fakeConfig({ 'explosions.enabled': true, 'explosions.maxExplosions': maxExplosions, 'explosions.frequency': 1 }));
                const data = { activeEditor: editor, isPowermodeActive: true } as PowermodeChangeTextDocumentEventData;
                const event = { contentChanges: [{ text: 'a' }] } as unknown as vscode.TextDocumentChangeEvent;
                try {
                    for (let i = 0; i < 5; i++) {
                        exploder.onDidChangeTextDocument(data, event);
                    }
                    assert.strictEqual((exploder as unknown as { activeDecorations: unknown[] }).activeDecorations.length, maxExplosions);
                } finally {
                    exploder.dispose();
                    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
                }
            });
        }
    });

    suite('chat CSS', () => {
        const presetNames = Object.keys(Presets);
        const explosions: unknown[] = ['matchEditor', 'off', ...presetNames, { size: 5 }, { preset: 'sparks', size: 5, duration: 0 }];
        const glows: unknown[] = ['on', 'off', { colors: ['#ff0000', '#0000ff'], cycle: 100, cycleLimit: 30 }, { cycleLimit: 0 }];
        const themeColors = ['#C586C0', '#569cd6', '#DCDCAA'];

        for (const presetName of presetNames) {
            test(`is generated for every chat setting with the ${presetName} preset`, () => {
                const theme: ThemeConfig = Presets[presetName];
                for (const chatExplosions of explosions) {
                    for (const glow of glows) {
                        for (const textOnly of [false, true]) {
                            // Explosions in the editor are on, so "matchEditor" has explosions too
                            const settings = { 'presets': presetName, 'explosions.enabled': true, 'chat.explosions': chatExplosions, 'chat.glow': glow, 'chat.textOnly': textOnly };
                            const context = `${presetName} ${JSON.stringify({ chatExplosions, glow, textOnly })}`;
                            const css = getChatEffectsCss(fakeConfig(settings), theme, themeColors);
                            assertValidCss(css, context);
                            if (chatExplosions !== 'off') {
                                assert.ok(css.includes('--powermode-write-head'), `${context}: no explosions`);
                            }
                            if (glow !== 'off') {
                                assert.ok(css.includes('--powermode-glow-level'), `${context}: no glow`);
                            }
                        }
                    }
                }
            });
        }

        test('is empty when chat effects are disabled', () => {
            assert.strictEqual(getChatEffectsCss(fakeConfig({ 'chat.enabled': false }), Presets.particles), '');
        });
    });

    suite('theme glow colors', () => {
        const workbench = () => vscode.workspace.getConfiguration('workbench');
        let originalTheme: string | undefined;
        suiteSetup(() => { originalTheme = workbench().inspect<string>('colorTheme')?.globalValue; });
        suiteTeardown(() => workbench().update('colorTheme', originalTheme, vscode.ConfigurationTarget.Global));

        // VS Code's own themes. Each must still be found and give at least two colors, or the glow falls back to the
        // chart colors (e.g. if VS Code changes how its theme files are written).
        const themes = [
            ...builtInThemeIds('vscode.theme-defaults', /dark_modern|light_modern|dark_plus|light_plus/),
            ...builtInThemeIds('vscode.theme-abyss', /abyss/),
            ...builtInThemeIds('vscode.theme-red', /red/i),
        ];

        test('the built-in themes are found', () => {
            assert.strictEqual(themes.length, 6, `found ${JSON.stringify(themes)}`);
        });

        for (const theme of themes) {
            test(theme, async () => {
                await workbench().update('colorTheme', theme, vscode.ConfigurationTarget.Global);
                const colors = getThemeGlowColors();
                assert.ok(colors.length >= 2, `only found ${JSON.stringify(colors)}`);
                for (const color of colors) {
                    assert.match(color, /^#[0-9a-f]{6}$/i);
                }
            });
        }
    });
});

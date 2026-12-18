import * as vscode from 'vscode';
import { Plugin, PowermodeChangeTextDocumentEventData } from '../plugin';
import { ThemeConfig, getConfigValue } from '../config/config';
import { LegacyShaker } from './legacy-screen-shaker';

export interface ScreenShakerConfig {
    "shake.enable": boolean;
    "shake.intensity"?: number;
    "shake.legacyMode"?: boolean;
}

export interface Shaker extends vscode.Disposable {
    shake(editor: vscode.TextEditor): void;
    unshake(): void;
}

// How long the editor stays shaken after the last keystroke
const UNSHAKE_DELAY = 1000;

export class ScreenShaker implements Plugin {
    private shaker: Shaker | undefined;
    private unshakeTimeout: NodeJS.Timeout | undefined;
    private config: ScreenShakerConfig = {} as ScreenShakerConfig;

    constructor(public themeConfig: ThemeConfig) {}

    public dispose = () => {
        clearTimeout(this.unshakeTimeout);
        this.shaker?.dispose();
        this.shaker = undefined;
    }

    public onPowermodeStart = (combo: number) => {
        // Do nothing
    }

    public onPowermodeStop = (combo: number) => {
        this.shaker?.unshake();
    }

    public onComboStop = (finalCombo: number) => {
        // Do nothing
    }

    public onDidChangeTextDocument = (data: PowermodeChangeTextDocumentEventData, event: vscode.TextDocumentChangeEvent) => {
        if (!this.shaker || !data.isPowermodeActive) {
            return;
        }

        this.shaker.shake(data.activeEditor);

        clearTimeout(this.unshakeTimeout);
        this.unshakeTimeout = setTimeout(() => this.shaker?.unshake(), UNSHAKE_DELAY);
    }

    public onDidChangeConfiguration = (config: vscode.WorkspaceConfiguration) => {
        const newConfig: ScreenShakerConfig = {
            "shake.enable": getConfigValue<boolean>('shake.enabled', config, this.themeConfig),
            "shake.intensity": getConfigValue<number>('shake.intensity', config, this.themeConfig),
            "shake.legacyMode": getConfigValue<boolean>('shake.legacyMode', config, this.themeConfig),
        };

        const changed = (Object.keys(newConfig) as (keyof ScreenShakerConfig)[]).some(key => this.config[key] !== newConfig[key]);
        if (!changed) {
            return;
        }

        this.config = newConfig;
        this.dispose();

        if (!this.config["shake.enable"]) {
            return;
        }

        const intensity = this.config["shake.intensity"] ?? 0;
        this.shaker = this.config["shake.legacyMode"] ? new LegacyShaker(intensity) : new TranslateShaker(intensity);
    }
}

/**
 * Shakes the editor by moving its whole content layer (the text, cursors and decorations) with the CSS "translate"
 * property. Unlike changing the layout of every line, this is cheap regardless of the size of the document,
 * and the cursor moves along with the text.
 *
 * Each shake creates a decoration type whose CSS moves the content of the focused editor, which is the one being
 * typed in. It is never applied to a range because VS Code inserts its CSS when it is created, and disposing it
 * removes the CSS again. The rule contains "&" (this decoration's selector) so it isn't scoped to this decoration's
 * elements, and the content layer already uses "transform" for scrolling, which "translate" is combined with.
 */
class TranslateShaker implements Shaker {
    private decoration: vscode.TextEditorDecorationType | undefined;

    constructor(private readonly intensity: number) {}

    public dispose = () => {
        this.unshake();
    }

    public shake = (editor: vscode.TextEditor) => {
        const offset = () => ((Math.random() * 2 - 1) * this.intensity).toFixed(1);

        const decoration = vscode.window.createTextEditorDecorationType({
            backgroundColor: `transparent; .monaco-editor.focused:not(&) > .overflow-guard > .monaco-scrollable-element > .lines-content { translate: ${offset()}px ${offset()}px; }`,
        });

        this.decoration?.dispose();
        this.decoration = decoration;
    }

    public unshake = () => {
        this.decoration?.dispose();
        this.decoration = undefined;
    }
}

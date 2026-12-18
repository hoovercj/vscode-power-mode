import * as vscode from 'vscode';
import { getConfigValue } from '../../config/config';
import { Plugin, PowermodeChangeTextDocumentEventData } from '../../plugin';
import { EditorComboMeterConfig } from '../editor-combo-meter';

export class StatusBarComboMeter implements Plugin<EditorComboMeterConfig> {

    private config: EditorComboMeterConfig | undefined;
    private statusBarItem: vscode.StatusBarItem | undefined;

    dispose = () => {
        if (!this.statusBarItem) {
            return;
        }
        this.statusBarItem.dispose();
        this.statusBarItem = undefined;
    }

    public onPowermodeStart = (combo: number) => {
        // Do nothing
    }

    public onPowermodeStop = (combo: number) => {
        // Do nothing
    }

    public onComboStart = (combo: number) => {
        this.updateStatusBar(combo);
    }

    public onComboStop = (combo: number) => {
        this.updateStatusBar(combo);
    }

    public onDidChangeTextDocument = (data: PowermodeChangeTextDocumentEventData, event: vscode.TextDocumentChangeEvent) => {
        this.updateStatusBar(data.currentCombo, data.isPowermodeActive);
    }

    public onDidChangeConfiguration = (config: EditorComboMeterConfig) => {
        const oldEnableComboCounter = this.config?.enableComboCounter;
        this.config = config;

        if (this.config.enableComboCounter === oldEnableComboCounter) {
            return;
        }

        if (this.config.enableComboCounter) {
            this.activate();
        } else {
            this.dispose();
        }
    }

    private activate = () => {
        if (this.statusBarItem) {
            return;
        }
        this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
    }

    private updateStatusBar = (combo: number, powermode?: boolean) => {
        if (!this.statusBarItem || !this.config) {
            return;
        }

        if (combo < Math.max(1, this.config.comboCounterThreshold)) {
            this.statusBarItem.hide();
            return;
        }

        const prefix = powermode ? 'POWER MODE!!! ' : '';
        this.statusBarItem.text = `${prefix}Combo: ${combo}`;
        this.statusBarItem.show();
    }
}
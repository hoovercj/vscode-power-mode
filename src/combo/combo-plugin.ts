import * as vscode from 'vscode';
import { getConfigValue, isConfigSet } from '../config/config';
import { Plugin, PowermodeChangeTextDocumentEventData } from '../plugin';
import { ComboFeatureConfig, ComboLocation, ComboLocationConfig, ComboPluginConfig } from './config';
import { EditorComboMeter } from './editor-combo-meter';
import { LegacyEditorComboMeter } from './legacy-editor-combo-meter';
import { StatusBarComboMeter } from './status-bar/status-bar-combo-meter';
import { StatusBarTimer } from './status-bar/status-bar-timer';

export class ComboPlugin implements Plugin {

    private plugins: Plugin<ComboPluginConfig>[] = [];
    private config: ComboPluginConfig | undefined;

    public onDidChangeConfiguration = (config: vscode.WorkspaceConfiguration) => {
        const oldLocation = this.config?.comboLocation ?? "off";
        const oldLegacyMode = this.config?.legacyMode;

        const newConfig: ComboPluginConfig = this.config = {
            comboLocation: comboLocationConfigToComboLocation(getConfigValue<ComboLocationConfig>("combo.location", config)),
            enableComboTimer: comboFeatureConfigToBoolean(getConfigValue<ComboFeatureConfig>("combo.timerEnabled", config)),
            enableComboCounter: comboFeatureConfigToBoolean(getConfigValue<ComboFeatureConfig>("combo.counterEnabled", config)),
            comboCounterSize: getConfigValue<number>("combo.counterSize", config),
            comboCounterThreshold: getConfigValue<number>("combo.counterThreshold", config),
            legacyMode: getConfigValue<boolean>("combo.legacyMode", config),
        }

        if (newConfig.comboLocation !== oldLocation || newConfig.legacyMode !== oldLegacyMode) {
            this.dispose();

            switch (newConfig.comboLocation) {
                case 'editor':
                    this.plugins.push(newConfig.legacyMode ? new LegacyEditorComboMeter() : new EditorComboMeter());
                    break;
                case 'statusbar':
                    this.plugins.push(new StatusBarComboMeter(), new StatusBarTimer());
                    break;
            }
        }

        this.plugins.forEach(plugin => plugin.onDidChangeConfiguration(newConfig));
    }

    public dispose(): void {
        for (const plugin of this.plugins.splice(0)) {
            plugin.dispose();
        }
    }

    public onPowermodeStart(combo: number): void {
        this.plugins.forEach(plugin => plugin.onPowermodeStart(combo));
    }

    public onPowermodeStop(combo: number): void {
        this.plugins.forEach(plugin => plugin.onPowermodeStop(combo));
    }

    public onComboStop(finalCombo: number): void {
        this.plugins.forEach(plugin => plugin.onComboStop(finalCombo));
    }

    public onDidChangeTextDocument(data: PowermodeChangeTextDocumentEventData, event: vscode.TextDocumentChangeEvent): void {
        this.plugins.forEach(plugin => plugin.onDidChangeTextDocument(data, event));
    }
}

const comboLocationConfigToComboLocation = (configLocation: ComboLocationConfig): ComboLocation => {
    // TODO: Add support for "default" to read a value from a preset
    switch (configLocation) {
        case 'editor':
        case 'off':
        case 'statusbar':
            return configLocation;
        case 'default':
        default:
            return 'editor';
    }
}

const comboFeatureConfigToBoolean = (value: ComboFeatureConfig): boolean => {
    // TODO: Add support for "default" to read a value from a preset
    switch (value) {
        case 'hide':
            return false;
        case 'default':
        case 'show':
        default:
            return true;
    }
}

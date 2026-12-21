import * as vscode from 'vscode';
import { Plugin, PowermodeChangeTextDocumentEventData } from '../plugin';
import { CSS_LEFT, CSS_TOP, getConfigValue, ThemeConfig } from '../config/config';
import { Presets } from '../config/presets';
import { objectToCssString } from '../combo/editor-decorations';
import { BackgroundMode, ExplosionOrder } from '../cursor-exploder/cursor-exploder';
import { getThemeGlowColors } from './theme-colors';

/** The explosion settings that can be customized for chat. Missing values come from the preset, or the editor's. */
export interface ChatExplosionSettings {
    preset?: string;
    customExplosions?: string[];
    backgroundMode?: BackgroundMode;
    size?: number;
    offset?: number;
    explosionOrder?: ExplosionOrder;
    duration?: number;
    customCss?: { [key: string]: string };
}

export interface ChatGlowSettings {
    colors?: string[];
    cycle?: number;
    cycleLimit?: number;
    brightness?: number;
    size?: number;
    duration?: number;
}

/** "matchEditor", "off", the name of a preset, or settings that change the editor's (or a preset's) explosions */
export type ChatExplosionsConfig = string | ChatExplosionSettings;
export type ChatGlowConfig = "on" | "off" | ChatGlowSettings;

const DEFAULT_GLOW = {
    cycle: 800,
    // In seconds
    cycleLimit: 60 * 60,
    brightness: 1.25,
    size: 8,
    duration: 1500,
};
// The longest the glow can keep cycling (in seconds), which keeps the CSS of the clock small
const MAX_CYCLE_LIMIT = 24 * 60 * 60;
// The glow's colors when the theme's colors aren't known
const FALLBACK_GLOW_COLORS = ["textLink-foreground", "charts-purple", "charts-red", "charts-yellow", "charts-green"].map(name => `var(--vscode-${name})`);

const DEFAULT_SIZE = 6;
const DEFAULT_OFFSET = 0.35;
const DEFAULT_DURATION = 1000;
// How long explosions take to fade out at the end of their duration
const FADE_DURATION = 200;
const JOLT_DURATION = 160;
// Chat explosions last this many times longer than in the editor, unless their duration is set for chat
const CHAT_DURATION_SCALE = 2;

// Custom properties that hold the images, and vary explosions by their position
const EXPLOSION_IMAGE = "--powermode-chat-explosion";
const VARIANT_SCALE = "--powermode-chat-scale";
const VARIANT_TRANSLATE = "--powermode-chat-translate";
const STAGGER = "--powermode-chat-stagger";
// The height of the image relative to its width, so explosions can be kept from hanging far below the text
const IMAGE_RATIO = "--powermode-chat-image-ratio";
// How far below the top of the text an explosion's image can reach. While a response streams the text being written
// is at the bottom of the chat, which cuts off anything further down.
const MAX_IMAGE_BOTTOM = "2.5em";

/**
 * Explosions are varied by their position, so the ones that are seen together (which play the same image in sync)
 * don't look identical: some are mirrored, smaller or bigger, and moved a little (but not down, where they could be
 * cut off at the bottom of the chat)
 */
const VARIANTS = [
    { scale: "1", translate: "0 0" },
    { scale: "-1 1", translate: "0.5ch -0.3rem" },
    { scale: "0.85", translate: "-0.6ch -0.15rem" },
    { scale: "-1.1 1.1", translate: "0.3ch -0.45rem" },
];
// When VS Code renders several paragraphs or list items at once, the earlier ones start this much later per position
// from the end, so they go off one after another
const STAGGER_STEP = 70;
const MAX_STAGGERED = 10;

/**
 * Adds Power Mode to chat responses while they stream in: explosions at whatever the response is doing (thinking,
 * running tools or writing text), and a jolt and a glow for every new chunk, tool call and progress label. The glow
 * cycles through the colors of the theme's syntax highlighting.
 *
 * Extensions don't get any events while a chat response streams, so this is done entirely with CSS. VS Code marks
 * the response that is streaming with "chat-response-loading" and renders each new chunk as new elements, so
 * effects attached to the last rendered element follow the text as it is written, and entry transitions
 * (@starting-style) play once for every chunk.
 *
 * The CSS is injected with a decoration type that is never applied to a range, because VS Code inserts its CSS when
 * it is created. The rules contain "&" (this decoration's selector) so they aren't scoped to this decoration's
 * elements. It relies on VS Code's internal class names, so if those change the effects stop without breaking chat.
 */
export class ChatEffects implements Plugin {
    private decoration: vscode.TextEditorDecorationType | undefined;
    private css: string | undefined;
    // The glow uses the theme's colors, so the CSS is updated when the theme changes (configuration changes cover
    // choosing a theme, and this covers switching between light and dark automatically)
    private readonly themeListener = vscode.window.onDidChangeActiveColorTheme(() =>
        this.onDidChangeConfiguration(vscode.workspace.getConfiguration("powermode")));

    constructor(public themeConfig: ThemeConfig) {}

    public dispose = () => {
        this.themeListener.dispose();
        this.removeDecoration();
    }

    private removeDecoration() {
        this.decoration?.dispose();
        this.decoration = undefined;
        this.css = undefined;
    }

    public onPowermodeStart = (combo: number) => {
        // Chat effects don't depend on the combo
    }

    public onPowermodeStop = (combo: number) => {
        // Chat effects don't depend on the combo
    }

    public onComboStop = (finalCombo: number) => {
        // Chat effects don't depend on the combo
    }

    public onDidChangeTextDocument = (data: PowermodeChangeTextDocumentEventData, event: vscode.TextDocumentChangeEvent) => {
        // Chat effects don't depend on typing
    }

    public onDidChangeConfiguration = (config: vscode.WorkspaceConfiguration) => {
        const css = getChatEffectsCss(config, this.themeConfig, getThemeGlowColors());
        if (css === this.css) {
            return;
        }

        this.removeDecoration();
        this.css = css;

        if (css) {
            this.decoration = vscode.window.createTextEditorDecorationType({
                backgroundColor: `transparent; ${css}`,
            });
        }
    }
}

interface ResolvedImage {
    /** The images, in the order they are used for explosions by position. The first one is used on its own. */
    urls: string[];
    backgroundMode: BackgroundMode;
    size: number;
    offset: number;
    duration: number;
    customCss: { [key: string]: string };
    /** The custom property that holds the image, so its (big) data URI is only in the CSS once */
    imageVariable?: string;
}

type CssProperties = { [property: string]: string | number };

/** Transitions that play when an element (or pseudo element) is rendered, from its starting style to its final style */
interface Motion {
    transitions: string[];
    starting: CssProperties;
    final: CssProperties;
}

const STREAMING_RESPONSE = ".interactive-response.chat-response-loading:not(&)";
const COMPLETED_RESPONSE = ".interactive-response.chat-most-recent-response:not(.chat-response-loading):not(&)";
// The response that is streaming, or the latest one, whose last element keeps its effects when the response completes
const LATEST_RESPONSE = ".interactive-response:is(.chat-response-loading, .chat-most-recent-response):not(&)";
// The parts of a response that show what it is doing: text, tool calls, and the box that groups tool calls
const ACTIVITY_PART = ":is(.chat-markdown-part, .chat-tool-invocation-part, .chat-thinking-box)";
// The last part of the given kind (":last-of-type" doesn't work because other elements follow it)
const lastPart = (response: string, part: string, following = part) => `${response} .value > ${part}:not(:has(~ ${following}))`;
const lastTextPart = (response: string) => lastPart(response, ".chat-markdown-part");
// The part of the given kind if it is the latest activity
const latestActivity = (response: string, part: string) => lastPart(response, part, ACTIVITY_PART);

/**
 * Elements that end at a write head, where explosions go. Explosions are anchored to the end of their text, and kept
 * within the "contained" elements (which become their containing block, so they must be as wide as the chat).
 * "Uncontained" elements are narrower or positioned by VS Code, so explosions are kept within the nearest positioned
 * ancestor instead. "Inline" elements are code lines, which are already clipped at the edges of their code block, so
 * the explosion is simply drawn after their text.
 */
interface WriteHeads {
    contained: string[];
    uncontained: string[];
    inline: string[];
}

/**
 * Where explosions go: the end of the text or code block being written, or (unless `textOnly`) the end of the latest
 * activity, which can also be the title of a tool call. With `overlap`, also every earlier paragraph, heading,
 * list item and tool call title, so their explosions finish while the next ones start (only while the response
 * streams, because a response that is rendered again would show all of them at once).
 */
function getWriteHeads(response: string, textOnly: boolean, overlap = false): WriteHeads {
    const text = textOnly ? lastTextPart(response) : latestActivity(response, ".chat-markdown-part");
    // A list's write heads are its items, so explosions are at the end of their text instead of below the list. VS Code
    // renders the whole text again as it streams, so earlier ones are limited to the ones that are staggered.
    const recent = `:nth-last-child(-n+${MAX_STAGGERED + 1})`;
    const textHeads = overlap ?
        [`${response} .value > .chat-markdown-part > :not(.code, ul, ol)${recent}`, `${response} .value > .chat-markdown-part > :is(ul, ol)${recent} > li${recent}`] :
        [`${text} > :last-child:not(.code, ul, ol)`, `${text} > :is(ul, ol):last-child > li:last-child`];
    const heads: WriteHeads = {
        contained: textHeads,
        uncontained: [],
        inline: [`${text} > .code:last-child .view-lines > .view-line:last-child > span`],
    };
    if (!textOnly) {
        const tool = overlap ? `${response} .value > .chat-tool-invocation-part` : latestActivity(response, ".chat-tool-invocation-part");
        // The title of a running tool call (with or without a wrapper), and of a completed one. Titles are only as
        // wide as their text, so the explosion is kept inside the containing block of the tool call instead. The
        // title of a completed tool call can also show its source (e.g. an MCP server) in a <small>, which isn't
        // a write head.
        heads.uncontained.push(
            `${tool} > .progress-container > .progress-step > :last-child`,
            `${tool} > div > .progress-container > .progress-step > :last-child`,
            `${tool} > .chat-confirmation-widget-container > .chat-confirmation-widget > .chat-confirmation-widget-title .rendered-markdown:not(small *) > :last-child`,
        );
    }
    return heads;
}

// The progress indicator (e.g. "Working · 5s"). Its label can't be used because VS Code masks it to animate label
// changes, which would hide the explosion.
const PROGRESS_INDICATOR = ".chat-working-progress-anchor > .chat-working-progress";

/**
 * The progress indicator while the response is thinking before it does anything else, or while it runs tool calls that
 * are grouped together (VS Code hides the title of the group and clips the tool calls in it)
 */
const progressWhileThinking = (response: string): WriteHeads => ({
    contained: [],
    uncontained: [
        `${response} .value:not(:has(> ${ACTIVITY_PART})) > ${PROGRESS_INDICATOR}`,
        `${latestActivity(response, ".chat-thinking-box")} ~ ${PROGRESS_INDICATOR}`,
    ],
    inline: [],
});

/**
 * @param themeColors the colors of the theme's syntax highlighting, which the glow cycles through by default
 * @returns the CSS for the chat effects, or an empty string if they are disabled
 */
export function getChatEffectsCss(config: vscode.WorkspaceConfiguration, themeConfig: ThemeConfig, themeColors: string[] = []): string {
    if (!getConfigValue<boolean>("chat.enabled", config, themeConfig)) {
        return "";
    }

    const editorExplosions = getEditorExplosions(config, themeConfig);
    const explosionsConfig = getConfigValue<ChatExplosionsConfig>("chat.explosions", config, themeConfig) ?? "matchEditor";
    const glowConfig = getConfigValue<ChatGlowConfig>("chat.glow", config, themeConfig) ?? "on";

    // A preset (by name, or in an object) starts from that preset instead of the editor's explosions
    const chatPreset = typeof explosionsConfig === "string" ? Presets[explosionsConfig]
        : typeof explosionsConfig === "object" && explosionsConfig.preset ? Presets[explosionsConfig.preset]
        : undefined;
    const explosions = explosionsConfig === "off" ? undefined
        : typeof explosionsConfig === "object" ? mergeExplosionSettings(chatPreset ? getPresetExplosions(chatPreset) : editorExplosions.settings, explosionsConfig)
        : chatPreset ? getPresetExplosions(chatPreset)
        // "matchEditor" matches the editor exactly, including whether explosions are enabled at all
        : editorExplosions.enabled ? editorExplosions.settings : undefined;

    const glow = glowConfig === "off" ? undefined
        : { ...DEFAULT_GLOW, ...(typeof glowConfig === "object" ? withoutUndefined(glowConfig) : {}) } as ChatGlowSettings;

    const shakeEnabled = getConfigValue<boolean>("shake.enabled", config, themeConfig);
    const joltDistance = shakeEnabled ? toNumber(getConfigValue<number>("shake.intensity", config, themeConfig), 0) : 0;

    // Only the text of responses gets effects, not tool calls or the progress indicator
    const textOnly = !!getConfigValue<boolean>("chat.textOnly", config, themeConfig);

    const rules: string[] = [];

    const explosionImage = explosions && resolveImage(explosions);
    // Explosions are on screen for less time in chat than in the editor (where they are left behind as you type), so
    // they last longer, unless their duration was set for chat
    const durationSetForChat = (typeof explosionsConfig === "object" && explosionsConfig.duration !== undefined) ||
        (chatPreset ?? themeConfig).chatExplosions?.duration !== undefined;
    if (explosionImage && !durationSetForChat) {
        explosionImage.duration *= CHAT_DURATION_SCALE;
    }
    // Explosions that stay for good (like Clippy) stay with the latest activity, so they aren't left behind on earlier
    // text, varied, or restarted when the label changes
    const staysForGood = explosionImage?.duration === 0;

    if (explosionImage) {
        // Every image is in a custom property on the responses (where pseudo elements inherit it), so each image's (big)
        // data URI is only in the CSS once. Explosions use the image of their position, and its height relative to its
        // width.
        const imageVariables: CssProperties = {};
        explosionImage.urls.forEach((url, index) => {
            imageVariables[`${EXPLOSION_IMAGE}-${index}`] = cssUrl(url);
            imageVariables[`${IMAGE_RATIO}-${index}`] = +(getImageRatio(url) ?? 1).toFixed(4);
        });
        explosionImage.imageVariable = EXPLOSION_IMAGE;
        imageVariables[EXPLOSION_IMAGE] = `var(${EXPLOSION_IMAGE}-0)`;
        imageVariables[IMAGE_RATIO] = `var(${IMAGE_RATIO}-0)`;
        rules.push(`.interactive-response:not(&) { ${objectToCssString(imageVariables)} }`);

        // VS Code cuts off each message at its edges, so explosions near the top or bottom of a response would be cut
        // off where it meets the next message. Responses only cut off what reaches further than an explosion.
        rules.push(`.monaco-tl-contents:has(> .interactive-response):not(&) { overflow: clip; overflow-clip-margin: ${explosionImage.size}rem; }`);

        // Like in the editor, an explosion appears with every change and lasts for its duration, so it disappears when
        // nothing changes for a while (e.g. while the response thinks). Every change renders a new element (a new chunk
        // of text, a new tool call title, or the progress indicator when it becomes the latest activity), and every
        // new element starts a new explosion. While a response streams, the explosions of earlier paragraphs, list
        // items and tool calls finish while the next ones start, so several can be seen at once. A duration of 0 keeps
        // it for good, also after the response completes.
        const motion = getFadeMotion(explosionImage.duration);
        rules.push(...getExplosionRules(getWriteHeads(STREAMING_RESPONSE, textOnly, !staysForGood), explosionImage, motion));
        rules.push(...getExplosionRules(getWriteHeads(COMPLETED_RESPONSE, textOnly), explosionImage, motion));
        if (!staysForGood) {
            rules.push(...getVariationRules(explosionImage.urls.length));
        }
        // While a response is thinking or running grouped tool calls, the explosion goes next to the progress
        // indicator, and starts again whenever its label changes
        if (!textOnly) {
            const progress = progressWhileThinking(STREAMING_RESPONSE);
            rules.push(...getExplosionRules(progress, explosionImage, motion));
            if (!staysForGood) {
                rules.push(getLabelChangeRule(progress));
            }
        }
    }

    // Every new chunk of text, and (unless textOnly) every new tool call and every change of the progress label, jolts
    // into place and glows. The latest text keeps glowing while it's being written.
    const text = `${LATEST_RESPONSE} .value > .chat-markdown-part:not(:has(~ .chat-markdown-part))`;
    const entering = [`${text} > :last-child:not(ul, ol)`, `${text} > :is(ul, ol):last-child > li:last-child`];
    if (!textOnly) {
        entering.push(
            `${STREAMING_RESPONSE} .value > :is(.chat-tool-invocation-part, .chat-thinking-box)`,
            `${STREAMING_RESPONSE} .chat-thinking-box .chat-thinking-tool-wrapper`,
            `${STREAMING_RESPONSE} .value > .chat-working-progress-anchor .progress-step`,
        );
    }
    const glowColors = glow && (glow.colors?.length ? glow.colors : themeColors.length >= 2 ? themeColors : FALLBACK_GLOW_COLORS);
    if (glow && glowColors) {
        const cycleLimit = Math.min(MAX_CYCLE_LIMIT, Math.max(0, toNumber(glow.cycleLimit, DEFAULT_GLOW.cycleLimit)));
        rules.push(...getGlowClockRules(glowColors, toNumber(glow.cycle, DEFAULT_GLOW.cycle), cycleLimit * 1000));
    }
    const entryCss = getEntryCss(joltDistance, glow, glowColors?.[0]);
    if (entryCss) {
        rules.push(`${entering.join(", ")} { ${entryCss} }`);
    }

    if (!rules.length) {
        return "";
    }

    // Only animate when the user hasn't asked to reduce motion
    return `@media (prefers-reduced-motion: no-preference) { ${rules.join(" ")} }`;
}

/**
 * @returns the preset with its chat-specific explosion values (if any) in place of its editor values
 */
function withChatExplosions(themeConfig: ThemeConfig): ThemeConfig {
    const chat = themeConfig.chatExplosions;
    if (!chat) {
        return themeConfig;
    }

    return {
        ...themeConfig,
        ...withoutUndefined({
            "explosions.customExplosions": chat.customExplosions,
            "explosions.backgroundMode": chat.backgroundMode,
            "explosions.size": chat.size,
            "explosions.offset": chat.offset,
            "explosions.explosionOrder": chat.explosionOrder,
            "explosions.duration": chat.duration,
            "explosions.customCss": chat.customCss,
        }),
    };
}

/**
 * The editor's explosion settings, as they are used in chat: values the user set win, then the preset's chat values,
 * then the preset's values
 */
function getEditorExplosions(config: vscode.WorkspaceConfiguration, presetConfig: ThemeConfig): { enabled: boolean, settings: ChatExplosionSettings } {
    const themeConfig = withChatExplosions(presetConfig);
    // Like in the editor, an empty list falls back to the preset's explosions
    const customExplosions = getConfigValue<string[]>("explosions.customExplosions", config, themeConfig);
    return {
        enabled: getConfigValue<boolean>("explosions.enabled", config, themeConfig),
        settings: {
            customExplosions: customExplosions?.length ? customExplosions : themeConfig["explosions.customExplosions"],
            backgroundMode: getConfigValue<BackgroundMode>("explosions.backgroundMode", config, themeConfig),
            size: getConfigValue<number>("explosions.size", config, themeConfig),
            offset: getConfigValue<number>("explosions.offset", config, themeConfig),
            explosionOrder: getConfigValue<ExplosionOrder>("explosions.explosionOrder", config, themeConfig),
            duration: getConfigValue<number>("explosions.duration", config, themeConfig),
            customCss: getConfigValue<{ [key: string]: string }>("explosions.customCss", config, themeConfig),
        },
    };
}

/**
 * @returns the explosions of a preset as they are shown in chat, without any of the editor's settings
 */
function getPresetExplosions(preset: ThemeConfig): ChatExplosionSettings {
    const chatPreset = withChatExplosions(preset);
    return withoutUndefined({
        customExplosions: chatPreset["explosions.customExplosions"],
        backgroundMode: chatPreset["explosions.backgroundMode"],
        size: chatPreset["explosions.size"],
        offset: chatPreset["explosions.offset"],
        explosionOrder: chatPreset["explosions.explosionOrder"],
        duration: chatPreset["explosions.duration"],
        customCss: chatPreset["explosions.customCss"],
    });
}

/**
 * Applies `overrides` on top of `base` (the editor's explosions, or the preset in the overrides)
 */
function mergeExplosionSettings(base: ChatExplosionSettings, overrides: ChatExplosionSettings): ChatExplosionSettings {
    const merged: ChatExplosionSettings = { ...base, ...withoutUndefined(overrides) };
    // Like in the editor, an empty list falls back to the other explosions
    if (!merged.customExplosions?.length) {
        merged.customExplosions = base.customExplosions;
    }
    return merged;
}

// The order of the images in each list when the order is "random", so it doesn't change whenever any setting changes
const randomOrders = new Map<string, string[]>();

function resolveImage(settings: ChatExplosionSettings): ResolvedImage | undefined {
    const images = (settings.customExplosions ?? []).filter(image => typeof image === "string" && image);
    if (!images.length) {
        return undefined;
    }

    // Explosions use the images in turn by their position: in order with "sequential", or in a random order (picked
    // once) with "random". A number uses only that image.
    let urls = images;
    if (typeof settings.explosionOrder === "number") {
        urls = [images[Math.min(images.length - 1, Math.max(0, Math.floor(settings.explosionOrder)))]];
    } else if (settings.explosionOrder === "random") {
        const key = images.join("|");
        let shuffled = randomOrders.get(key);
        if (!shuffled) {
            shuffled = images.slice();
            for (let i = shuffled.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
            }
            randomOrders.set(key, shuffled);
        }
        urls = shuffled;
    }

    return {
        urls,
        backgroundMode: settings.backgroundMode === "image" ? "image" : "mask",
        size: toNumber(settings.size, DEFAULT_SIZE),
        offset: toNumber(settings.offset, DEFAULT_OFFSET),
        duration: Math.max(0, toNumber(settings.duration, DEFAULT_DURATION)),
        customCss: settings.customCss ?? {},
    };
}

/**
 * The explosion's image, at the top left of its box like in the editor
 */
function getImageCss(image: ResolvedImage): string {
    const url = image.imageVariable ? `var(${image.imageVariable})` : cssUrl(image.urls[0]);
    return image.backgroundMode === "mask" ? objectToCssString({
        ["background-color"]: "currentColor",
        ["-webkit-mask-image"]: url,
        ["-webkit-mask-repeat"]: "no-repeat",
        ["-webkit-mask-size"]: "contain",
        filter: "saturate(150%)",
    }) : objectToCssString({
        ["background-image"]: url,
        ["background-repeat"]: "no-repeat",
        ["background-size"]: "contain",
    });
}

function cssUrl(url: string): string {
    return `url("${url.replace(/"/g, "%22")}")`;
}

/**
 * @returns the height of the image relative to its width, read from the header of a GIF, PNG or SVG data URI, or
 * undefined if it isn't known
 */
function getImageRatio(url: string): number | undefined {
    const dataUri = /^data:image\/([a-z+]+)[^,]*?(;base64)?,/i.exec(url);
    if (!dataUri) {
        return undefined;
    }

    try {
        const type = dataUri[1].toLowerCase();
        const data = url.slice(dataUri[0].length);
        if (type === "svg+xml") {
            const svg = dataUri[2] ? Buffer.from(data, "base64").toString("utf8") : decodeURIComponent(data);
            const viewBox = /viewBox=["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
            return viewBox ? ratio(+viewBox[1], +viewBox[2]) : undefined;
        }

        const header = Buffer.from(data.slice(0, 44), "base64");
        if (type === "gif" && header.length >= 10) {
            return ratio(header.readUInt16LE(6), header.readUInt16LE(8));
        }
        if (type === "png" && header.length >= 24) {
            return ratio(header.readUInt32BE(16), header.readUInt32BE(20));
        }
    } catch {
        // The image is still used, without knowing its size
    }
    return undefined;
}

function ratio(width: number, height: number): number | undefined {
    return width > 0 && height > 0 ? height / width : undefined;
}

/**
 * Where the top of an explosion is relative to the top of the text, like in the editor, but raised if needed so its
 * image (at the top of its box, as wide as the box unless that makes it taller than the box) doesn't reach more than
 * MAX_IMAGE_BOTTOM below the text
 */
function getCappedTop(image: ResolvedImage): string {
    const imageHeight = `min(${image.size}ch * var(${IMAGE_RATIO}, 1), ${image.size}rem)`;
    return `min(${getTop(image)}, ${MAX_IMAGE_BOTTOM} - ${imageHeight})`;
}

/**
 * Varies explosions by the position of their element (or the element it is in): which image they use, how they're
 * mirrored, scaled and moved, and (for paragraphs and list items that VS Code renders at the same time) how much later
 * they start. The custom properties are set on the elements and inherited by their explosions.
 */
function getVariationRules(imageCount: number): string[] {
    const response = ".interactive-response:not(&)";
    const containers = [".value", ".chat-markdown-part", ":is(ul, ol)"];
    const rules: string[] = [];

    for (const container of containers) {
        const children = (selector: string) => `${response} ${container} > ${selector}`;
        if (imageCount > 1) {
            for (let index = 0; index < imageCount; index++) {
                rules.push(`${children(`:nth-child(${imageCount}n+${index + 1})`)} { ${EXPLOSION_IMAGE}: var(${EXPLOSION_IMAGE}-${index}); ${IMAGE_RATIO}: var(${IMAGE_RATIO}-${index}); }`);
            }
        }
        VARIANTS.forEach((variant, index) => {
            rules.push(`${children(`:nth-child(${VARIANTS.length}n+${index + 1})`)} { ${VARIANT_SCALE}: ${variant.scale}; ${VARIANT_TRANSLATE}: ${variant.translate}; }`);
        });
    }

    // Counted from the end, so the latest one always starts right away
    for (const container of containers.slice(1)) {
        const children = (selector: string) => `${response} ${container} > ${selector}`;
        rules.push(`${children("*")} { ${STAGGER}: 0ms; }`);
        for (let fromEnd = 2; fromEnd <= MAX_STAGGERED + 1; fromEnd++) {
            const selector = fromEnd <= MAX_STAGGERED ? `:nth-last-child(${fromEnd})` : `:nth-last-child(n+${fromEnd})`;
            rules.push(`${children(selector)} { ${STAGGER}: ${(fromEnd - 1) * STAGGER_STEP}ms; }`);
        }
    }
    return rules;
}

/**
 * An explosion at the end of the text being written, placed like in the editor: a box X ch wide and X rem tall
 * with the image at its top left, centered on the write head and moved up by the offset, so presets and custom CSS
 * look the same as in the editor. Its margins cancel out its size so the text doesn't move.
 */
function getWriteHeadCss(image: ResolvedImage): string {
    const marginLeft = getMarginLeft(image);
    // The custom position is part of the margin and top
    const customCss = { ...image.customCss };
    delete customCss[CSS_LEFT];
    delete customCss[CSS_TOP];

    return objectToCssString({
        content: '""',
        display: "inline-block",
        position: "relative",
        // The top of the text, like the top of the character that an explosion is attached to in the editor
        ["vertical-align"]: "text-top",
        // The same in titles and the progress indicator, which lay out their content in a row
        ["align-self"]: "flex-start",
        width: `${image.size}ch`,
        height: `${image.size}rem`,
        top: `calc(${getCappedTop(image)})`,
        ["margin-left"]: marginLeft,
        ["margin-right"]: `calc(-${image.size}ch - (${marginLeft}))`,
        ["margin-bottom"]: `-${image.size}rem`,
        ["z-index"]: 1,
        ["pointer-events"]: "none",
    }) + " " + VARIATION_CSS + " " + getImageCss(image) + " " + objectToCssString(customCss);
}

const WRITE_HEAD_ANCHOR = "--powermode-write-head";

// Explosions are varied by their position (see getVariationRules). Explosions that aren't varied (like Clippy) don't
// have the properties, so nothing changes.
const VARIATION_CSS = objectToCssString({
    scale: `var(${VARIANT_SCALE}, 1)`,
    translate: `var(${VARIANT_TRANSLATE}, 0 0)`,
});

/**
 * Where the explosion is relative to the write head, like in the editor: by default centered on it (the box is drawn
 * from its left edge), or moved by the preset's or user's custom CSS
 */
function getMarginLeft(image: ResolvedImage): string {
    const custom = image.customCss[CSS_LEFT];
    return typeof custom === "string" || typeof custom === "number" ? String(custom) : `-${Math.floor((image.size - 1) / 2)}ch`;
}

function getTop(image: ResolvedImage): string {
    const custom = image.customCss[CSS_TOP];
    return typeof custom === "string" || typeof custom === "number" ? String(custom) : `-${image.size * image.offset}rem`;
}

/**
 * The rules that draw explosions at the given write heads. Where CSS anchor positioning is supported, the element's
 * ::after marks the write head and its ::before is the explosion, placed relative to the mark like in the editor but
 * kept inside its containing block, so it isn't cut off when the text ends near the edge of the chat.
 * Otherwise the explosion is drawn after the text.
 */
function getExplosionRules(heads: WriteHeads, image: ResolvedImage, motion?: Motion): string[] {
    const list = (selectors: string[], pseudoElement = "") => selectors.map(selector => selector + pseudoElement).join(", ");
    const extraCss = motion ? getMotionCss(motion) : "";
    const inlineCss = `${getWriteHeadCss(image)} ${extraCss}`;
    const rules: string[] = [];

    const anchored = [...heads.contained, ...heads.uncontained];
    if (anchored.length) {
        const anchoredRules: string[] = [];
        if (heads.contained.length) {
            anchoredRules.push(`${list(heads.contained)} { position: relative; }`);
        }
        anchoredRules.push(`${list(anchored)} { anchor-scope: ${WRITE_HEAD_ANCHOR}; }`);
        anchoredRules.push(`${list(anchored, "::after")} { ${getWriteHeadMarkCss()} }`);
        anchoredRules.push(`${list(anchored, "::before")} { ${getAnchoredExplosionCss(image)} ${extraCss} }`);
        rules.push(`@supports (anchor-name: ${WRITE_HEAD_ANCHOR}) { ${anchoredRules.join(" ")} }`);
        rules.push(`@supports not (anchor-name: ${WRITE_HEAD_ANCHOR}) { ${list(anchored, "::after")} { ${inlineCss} } }`);
    }

    if (heads.inline.length) {
        rules.push(`${list(heads.inline, "::after")} { ${inlineCss} }`);
    }
    return rules;
}

/**
 * An empty mark at the end of the text, at the top of the text like the character an explosion is attached to in the
 * editor (also in titles and the progress indicator, which lay out their content in a row)
 */
function getWriteHeadMarkCss(): string {
    return objectToCssString({
        content: '""',
        display: "inline-block",
        width: 0,
        height: "1em",
        ["vertical-align"]: "text-top",
        ["align-self"]: "flex-start",
        ["anchor-name"]: WRITE_HEAD_ANCHOR,
    });
}

/**
 * The explosion, positioned relative to the write head mark like in the editor, but moved left as far as needed (and
 * no further than the left edge) to keep it inside its containing block
 */
function getAnchoredExplosionCss(image: ResolvedImage): string {
    const width = `${image.size}ch`;
    const customCss = { ...image.customCss };
    delete customCss[CSS_LEFT];
    delete customCss[CSS_TOP];

    return objectToCssString({
        content: '""',
        position: "absolute",
        ["position-anchor"]: WRITE_HEAD_ANCHOR,
        width,
        height: `${image.size}rem`,
        left: `clamp(0px, calc(anchor(left) + (${getMarginLeft(image)})), calc(100% - ${width}))`,
        top: `calc(anchor(top) + ${getCappedTop(image)})`,
        ["z-index"]: 1,
        ["pointer-events"]: "none",
    }) + " " + VARIATION_CSS + " " + getImageCss(image) + " " + objectToCssString(customCss);
}

/**
 * Shows an explosion for `duration` milliseconds from when its element is rendered and then fades it out, or keeps it
 * for good if the duration is 0. When a response completes, VS Code keeps its last element (unless it re-renders the
 * response, e.g. when it ends with a code block), so the explosion keeps fading from the last change.
 * Explosions that are staggered (see getVariationRules) are clipped away until they start, and last as long after.
 */
function getFadeMotion(duration: number): Motion | undefined {
    if (duration === 0) {
        return undefined;
    }

    const fade = Math.min(FADE_DURATION, duration);
    const stagger = `var(${STAGGER}, 0ms)`;
    return {
        transitions: [
            `clip-path 0s linear ${stagger}`,
            `opacity ${fade}ms ease-in calc(${duration - fade}ms + ${stagger})`,
            `visibility 0s linear calc(${duration}ms + ${stagger})`,
        ],
        starting: { ["clip-path"]: "inset(50%)", opacity: 1, visibility: "visible" },
        // Hidden explosions aren't painted (so animated images don't keep running)
        final: { ["clip-path"]: "inset(0)", opacity: 0, visibility: "hidden" },
    };
}

/**
 * The explosion next to the progress indicator is removed while VS Code animates the old label out, so it is rendered
 * again (and starts again) when the new label comes in
 */
function getLabelChangeRule(progress: WriteHeads): string {
    const selectors = progress.uncontained.map(selector => `${selector}:has(> .chat-activity-label-wipe-out)::before`);
    return `@supports (anchor-name: ${WRITE_HEAD_ANCHOR}) { ${selectors.join(", ")} { display: none; } }`;
}

function getMotionCss(motion: Motion): string {
    return objectToCssString({ ...motion.final, transition: motion.transitions.join(", ") }) +
        ` @starting-style { ${objectToCssString(motion.starting)} }`;
}

// Custom properties of the glow
const GLOW_LAP_GROUP = "--powermode-glow-lap-group";
const GLOW_LAP = "--powermode-glow-lap";
const GLOW_COLOR = "--powermode-glow-color";
const GLOW_LEVEL = "--powermode-glow-level";
// The glow's colors and brightness change in steps this long
const GLOW_STEP = 100;

/**
 * A chain of custom properties that are switched off one after another (by default `step` milliseconds apart), so the
 * property that refers to them goes through their values in order. Custom properties can't be animated with
 * @keyframes from a decoration, but discrete transitions with delays can switch them off at the right times.
 */
function getSteps(prefix: string, values: (string | number)[], step: number, fallback: string, delay = (i: number) => (i + 1) * step) {
    const names = values.map((_, i) => `${prefix}-${i}`);
    return {
        // The current value: the first property that hasn't been switched off yet
        value: names.reduceRight((inner, name) => `var(${name}, ${inner})`, fallback),
        reset: names.map((name, i) => `${name}: ${values[i]};`).join(" "),
        play: names.map(name => `${name}: initial;`).join(" "),
        transitions: names.map((name, i) => `${name} 0s linear ${delay(i)}ms allow-discrete`),
    };
}

/**
 * The glow's color clock: while a response streams, the glow cycles through the colors (blending from one to the next
 * and pulsing once for each). VS Code replaces the text being written with a new element for every chunk, which
 * would start an animation on it over, so the clock runs on elements that last for the whole response, and the text
 * reads the current color from them.
 *
 * Transitions only run once, so the clock works like an odometer with two counters: the tree row of the response counts
 * groups of laps (from when the row is created for a new response), each new group restarts the count of laps on the
 * row's contents, and each new lap restarts the color lap on the response. Every count alternates between two sets of
 * steps so that every new group or lap changes them (container style queries apply the set of the current group or
 * lap). Two counters keep the CSS small: it grows with the square root of the number of laps.
 */
function getGlowClockRules(colors: string[], cycle: number, limit: number): string[] {
    const lap = Math.max(GLOW_STEP * 2, colors.length * Math.max(GLOW_STEP, cycle));
    const lapCount = Math.ceil(limit / lap);
    if (lapCount < 1) {
        return [];
    }

    const stepCount = Math.round(lap / GLOW_STEP);
    const colorSteps = [...Array(stepCount).keys()].map(i => {
        const position = i * colors.length / stepCount;
        const from = Math.floor(position);
        const progress = position - from;
        const blend = `color-mix(in oklab, ${colors[from]} ${Math.round((1 - progress) * 100)}%, ${colors[(from + 1) % colors.length]})`;
        // One pulse per color
        const pulse = 0.65 + 0.35 * Math.cos(progress * Math.PI * 2);
        return `color-mix(in oklab, ${blend} ${Math.round(pulse * 100)}%, transparent)`;
    });

    // An even number of laps per group, so the last lap (1) and the first lap of the next group (0) are different
    const lapsPerGroup = 2 * Math.ceil(Math.sqrt(lapCount) / 2);
    const groupCount = Math.ceil(lapCount / lapsPerGroup);
    const group = lapsPerGroup * lap;
    // Counts alternate between 0 and 1. They start from a third value (switched off right away), so that the first
    // count is a change too.
    const counts = (count: number) => ["start", ...[...Array(count).keys()].map(i => i % 2)];
    const groups = getSteps(`${GLOW_LAP_GROUP}-at`, counts(groupCount), group, "end", i => i * group + 1);
    const lapSets = [0, 1].map(set => getSteps(`${GLOW_LAP}-${set}-at`, counts(lapsPerGroup), lap, "end", i => i * lap + 1));
    const colorSets = [0, 1].map(set => getSteps(`${GLOW_COLOR}-${set}`, colorSteps, GLOW_STEP, colors[0]));
    const tree = ".monaco-tl-row:has(> .monaco-tl-contents > .interactive-response.chat-response-loading)";
    const row = ".monaco-tl-contents:has(> .interactive-response.chat-response-loading)";
    const alternate = (property: string, sets: ReturnType<typeof getSteps>[], counter: string) =>
        sets.map((set, i) => `@container style(${counter}: ${i}) { ${set.play} transition: ${set.transitions.join(", ")}; ${property}: ${set.value}; }`).join(" ");

    // Only the response that is streaming (and the latest one, whose text keeps its glow when it completes) has the
    // clock, because everything in a response inherits its custom properties
    return [
        `${tree}:not(&) { ${groups.play} ${GLOW_LAP_GROUP}: ${groups.value}; transition: ${groups.transitions.join(", ")}; @starting-style { ${groups.reset} } }`,
        `${row}:not(&) { ${lapSets[0].reset} ${lapSets[1].reset} ${alternate(GLOW_LAP, lapSets, GLOW_LAP_GROUP)} }`,
        `${LATEST_RESPONSE} { ${colorSets[0].reset} ${colorSets[1].reset} ${alternate(GLOW_COLOR, colorSets, GLOW_LAP)} }`,
    ];
}

/**
 * New chunks are rendered as new elements, so @starting-style makes each one jolt (translate) into place, and glow
 * in the color of the clock. The glow's brightness starts over with every chunk: the text being written glows fully,
 * and the glow fades when it stops changing.
 */
function getEntryCss(joltDistance: number, glow: ChatGlowSettings | undefined, firstColor: string | undefined): string {
    const transitions: string[] = [];
    const startingStyle: string[] = [];
    let css = "";

    if (joltDistance > 0) {
        transitions.push(`translate ${JOLT_DURATION}ms ease-out`);
        startingStyle.push(`translate: ${joltDistance}px -${joltDistance}px;`);
    }

    if (glow) {
        // Full brightness for the first 60% of the duration, then fading
        const duration = Math.max(0, toNumber(glow.duration, DEFAULT_GLOW.duration));
        const stepCount = Math.ceil(duration / GLOW_STEP);
        const hold = Math.round(stepCount * 0.6);
        const levels = [...Array(stepCount).keys()].map(i => i < hold ? 1 : +(1 - (i - hold + 1) / (stepCount - hold + 1)).toFixed(3));
        const level = duration === 0 ? "1" : getSteps(GLOW_LEVEL, levels, GLOW_STEP, "0");
        const brightness = toNumber(glow.brightness, DEFAULT_GLOW.brightness);
        const size = toNumber(glow.size, DEFAULT_GLOW.size);
        const color = `color-mix(in oklab, var(${GLOW_COLOR}, ${firstColor}) calc(var(${GLOW_LEVEL}) * 100%), transparent)`;

        if (typeof level === "string") {
            css += `${GLOW_LEVEL}: ${level}; `;
        } else {
            css += `${level.play} ${GLOW_LEVEL}: ${level.value}; `;
            transitions.push(...level.transitions);
            startingStyle.push(level.reset);
        }
        css += objectToCssString({
            filter: `brightness(calc(1 + ${brightness - 1} * var(${GLOW_LEVEL}))) drop-shadow(0 0 ${+(size * 0.4).toFixed(2)}px ${color}) drop-shadow(0 0 ${size}px ${color})`,
        });
    }

    if (!transitions.length && !css) {
        return "";
    }

    return `${css} ${transitions.length ? `transition: ${transitions.join(", ")};` : ""} @starting-style { ${startingStyle.join(" ")} }`;
}

function toNumber(value: unknown, fallback: number): number {
    const number = Number(value);
    return value !== null && value !== undefined && value !== "" && Number.isFinite(number) ? number : fallback;
}

function withoutUndefined<T extends object>(value: T): Partial<T> {
    const result: Partial<T> = {};
    for (const key of Object.keys(value) as (keyof T)[]) {
        if (value[key] !== undefined && value[key] !== null) {
            result[key] = value[key];
        }
    }
    return result;
}

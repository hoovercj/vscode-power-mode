import * as vscode from 'vscode';
import { Plugin, PowermodeChangeTextDocumentEventData } from '../plugin';
import { CSS_LEFT, CSS_TOP, getConfigValue, ThemeConfig } from '../config/config';
import { Presets } from '../config/presets';
import { objectToCssString } from '../combo/editor-decorations';
import { BackgroundMode, ExplosionOrder } from '../cursor-exploder/cursor-exploder';

/** The explosion settings that can be customized for chat. Missing values fall back to the editor's. */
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

export interface ChatFlashSettings {
    color?: string;
    brightness?: number;
    glow?: number;
    duration?: number;
    customCss?: { [key: string]: string };
}

export type ChatExplosionsConfig = "editor" | "off" | ChatExplosionSettings;
export type ChatCompletionBurstConfig = "on" | "off" | ChatExplosionSettings;
export type ChatFlashConfig = "on" | "off" | ChatFlashSettings;

const DEFAULT_FLASH = {
    color: "#ffd23f",
    brightness: 2.2,
    glow: 6,
    duration: 260,
};

const DEFAULT_SIZE = 6;
const DEFAULT_OFFSET = 0.35;
const DEFAULT_DURATION = 1000;
// How long explosions take to fade out at the end of their duration
const FADE_DURATION = 200;
const JOLT_DURATION = 160;
const BURST_DURATION = 1100;
// The completion burst uses the chat explosion image this many times bigger, unless it has its own size
const BURST_SCALE = 3;
// Chat explosions last this many times longer than in the editor, unless their duration is set for chat
const CHAT_DURATION_SCALE = 2;

// Custom properties that hold the images, and vary explosions by their position
const EXPLOSION_IMAGE = "--powermode-chat-explosion";
const BURST_IMAGE = "--powermode-chat-burst";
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
 * Adds Power Mode to chat responses while they stream in: explosions at the end of the text being written,
 * a jolt and a flash for every new chunk, and a burst when the response completes.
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

    constructor(public themeConfig: ThemeConfig) {}

    public dispose = () => {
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
        const css = getChatEffectsCss(config, this.themeConfig);
        if (css === this.css) {
            return;
        }

        this.dispose();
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
 * Where explosions go: the end of the text or code block being written, or with `followActivity` the end of the
 * latest activity, which can also be the title of a tool call. With `overlap`, also every earlier paragraph, heading,
 * list item and tool call title, so their explosions finish while the next ones start (only while the response
 * streams, because a response that is rendered again would show all of them at once).
 */
function getWriteHeads(response: string, followActivity: boolean, overlap = false): WriteHeads {
    const text = followActivity ? latestActivity(response, ".chat-markdown-part") : lastTextPart(response);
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
    if (followActivity) {
        const tool = overlap ? `${response} .value > .chat-tool-invocation-part` : latestActivity(response, ".chat-tool-invocation-part");
        // The title of a running tool call (with or without a wrapper), and of a completed one. Titles are only as
        // wide as their text, so the explosion is kept inside the containing block of the tool call instead.
        heads.uncontained.push(
            `${tool} > .progress-container > .progress-step > :last-child`,
            `${tool} > div > .progress-container > .progress-step > :last-child`,
            `${tool} > .chat-confirmation-widget-container > .chat-confirmation-widget > .chat-confirmation-widget-title .rendered-markdown > :last-child`,
        );
    }
    return heads;
}

// The progress indicator (e.g. "Working · 5s"). Its label can't be used because VS Code masks it to animate label
// changes, which would hide the explosion.
const PROGRESS_INDICATOR = ".chat-working-progress-anchor > .chat-working-progress";

/**
 * With `followActivity`, the progress indicator while the response is thinking before it does anything else, or while
 * it runs tool calls that are grouped together (VS Code hides the title of the group and clips the tool calls in it)
 */
const progressWhileThinking = (response: string): WriteHeads => ({
    contained: [],
    uncontained: [
        `${response} .value:not(:has(> ${ACTIVITY_PART})) > ${PROGRESS_INDICATOR}`,
        `${latestActivity(response, ".chat-thinking-box")} ~ ${PROGRESS_INDICATOR}`,
    ],
    inline: [],
});

// The progress indicator before the response has any text
const progressBeforeText = (response: string): WriteHeads => ({
    contained: [],
    uncontained: [`${response} .value:not(:has(> .chat-markdown-part)) > ${PROGRESS_INDICATOR}`],
    inline: [],
});

/**
 * @returns the CSS for the chat effects, or an empty string if they are disabled
 */
export function getChatEffectsCss(config: vscode.WorkspaceConfiguration, themeConfig: ThemeConfig): string {
    if (!getConfigValue<boolean>("chat.enabled", config, themeConfig)) {
        return "";
    }

    const editorExplosions = getEditorExplosions(config, themeConfig);
    const explosionsConfig = getConfigValue<ChatExplosionsConfig>("chat.explosions", config, themeConfig) ?? "editor";
    const burstConfig = getConfigValue<ChatCompletionBurstConfig>("chat.completionBurst", config, themeConfig) ?? "on";
    const flashConfig = getConfigValue<ChatFlashConfig>("chat.flash", config, themeConfig) ?? "on";

    // "editor" matches the editor exactly, including whether explosions are enabled at all
    const explosions = explosionsConfig === "off" ? undefined
        : typeof explosionsConfig === "object" ? mergeExplosionSettings(editorExplosions.settings, explosionsConfig)
        : editorExplosions.enabled ? editorExplosions.settings : undefined;

    // The burst uses the same image as the chat explosions (or the editor's if those are off), just bigger
    const burstBase = explosions ?? editorExplosions.settings;
    const scaledBurstBase = { ...burstBase, size: toNumber(burstBase.size, DEFAULT_SIZE) * BURST_SCALE };
    const burst = burstConfig === "off" ? undefined
        : typeof burstConfig === "object" ? mergeExplosionSettings(scaledBurstBase, burstConfig, BURST_SCALE)
        : scaledBurstBase;
    // The burst is centered below the response, so CSS that places explosions next to the cursor doesn't apply,
    // unless it was set for the burst itself
    if (burst && !(typeof burstConfig === "object" && burstConfig.customCss)) {
        burst.customCss = withoutPlacementCss(burst.customCss);
    }

    const flash = flashConfig === "off" ? undefined
        : { ...DEFAULT_FLASH, ...(typeof flashConfig === "object" ? withoutUndefined(flashConfig) : {}) } as ChatFlashSettings;

    const shakeEnabled = getConfigValue<boolean>("shake.enabled", config, themeConfig);
    const joltDistance = shakeEnabled ? toNumber(getConfigValue<number>("shake.intensity", config, themeConfig), 0) : 0;

    const followActivity = getConfigValue<boolean>("chat.followActivity", config, themeConfig) ?? true;

    const rules: string[] = [];

    const explosionImage = explosions && resolveImage(explosions);
    // Explosions are on screen for less time in chat than in the editor (where they are left behind as you type), so
    // they last longer, unless their duration was set for chat
    const durationSetForChat = (typeof explosionsConfig === "object" && explosionsConfig.duration !== undefined) ||
        themeConfig.chatExplosions?.duration !== undefined;
    if (explosionImage && !durationSetForChat) {
        explosionImage.duration *= CHAT_DURATION_SCALE;
    }
    // Explosions that stay for good (like Clippy) stay with the latest activity, so they aren't left behind on earlier
    // text, varied, or restarted when the label changes
    const staysForGood = explosionImage?.duration === 0;
    const burstImage = burst && resolveImage(burst);

    // Every image is in a custom property on the responses (where pseudo elements inherit it), so each image's (big)
    // data URI is only in the CSS once. Explosions use the image of their position, and its height relative to its width.
    const imageVariables: CssProperties = {};
    explosionImage?.urls.forEach((url, index) => {
        imageVariables[`${EXPLOSION_IMAGE}-${index}`] = cssUrl(url);
        imageVariables[`${IMAGE_RATIO}-${index}`] = +(getImageRatio(url) ?? 1).toFixed(4);
    });
    if (explosionImage) {
        explosionImage.imageVariable = EXPLOSION_IMAGE;
        imageVariables[EXPLOSION_IMAGE] = `var(${EXPLOSION_IMAGE}-0)`;
        imageVariables[IMAGE_RATIO] = `var(${IMAGE_RATIO}-0)`;
    }
    if (burstImage) {
        const url = cssUrl(burstImage.urls[0]);
        burstImage.imageVariable = Object.keys(imageVariables).find(name => imageVariables[name] === url) ?? BURST_IMAGE;
        imageVariables[burstImage.imageVariable] = url;
    }
    if (Object.keys(imageVariables).length) {
        rules.push(`.interactive-response:not(&) { ${objectToCssString(imageVariables)} }`);
    }

    // VS Code cuts off each message at its edges, so explosions near the top or bottom of a response would be cut off
    // where it meets the next message. Responses only cut off what reaches further than the biggest explosion.
    if (explosionImage || burstImage) {
        const margin = Math.max(explosionImage?.size ?? 0, burstImage?.size ?? 0);
        rules.push(`.monaco-tl-contents:has(> .interactive-response):not(&) { overflow: clip; overflow-clip-margin: ${margin}rem; }`);
    }

    if (explosionImage) {
        // Like in the editor, an explosion appears with every change and lasts for its duration, so it disappears when
        // nothing changes for a while (e.g. while the response thinks). Every change renders a new element (a new chunk
        // of text, a new tool call title, or the progress indicator when it becomes the latest activity), and every
        // new element starts a new explosion. While a response streams, the explosions of earlier paragraphs, list
        // items and tool calls finish while the next ones start, so several can be seen at once. A duration of 0 keeps
        // it for good, also after the response completes.
        const motion = getFadeMotion(explosionImage.duration);
        rules.push(...getExplosionRules(getWriteHeads(STREAMING_RESPONSE, followActivity, !staysForGood), explosionImage, motion));
        rules.push(...getExplosionRules(getWriteHeads(COMPLETED_RESPONSE, followActivity), explosionImage, motion));
        if (!staysForGood) {
            rules.push(...getVariationRules(explosionImage.urls.length));
        }
        // While a response is thinking or running grouped tool calls, the explosion goes next to the progress
        // indicator, and starts again whenever its label changes. Without followActivity, only explosions that stay for
        // good (like Clippy) wait for the text.
        if (followActivity) {
            const progress = progressWhileThinking(STREAMING_RESPONSE);
            rules.push(...getExplosionRules(progress, explosionImage, motion));
            if (!staysForGood) {
                rules.push(getLabelChangeRule(progress));
            }
        } else if (staysForGood) {
            rules.push(...getExplosionRules(progressBeforeText(STREAMING_RESPONSE), explosionImage));
        }
    }

    const entryCss = getEntryTransitionCss(joltDistance, flash);
    if (entryCss) {
        // Every chunk of text, every new tool call, and every change of the progress label
        rules.push([
            `${lastTextPart(STREAMING_RESPONSE)} > *`,
            `${STREAMING_RESPONSE} .value > :is(.chat-tool-invocation-part, .chat-thinking-box)`,
            `${STREAMING_RESPONSE} .chat-thinking-box .chat-thinking-tool-wrapper`,
            `${STREAMING_RESPONSE} .value > .chat-working-progress-anchor .progress-step`,
        ].join(", ") + ` { ${entryCss} }`);
    }

    if (burstImage) {
        rules.push(`${lastTextPart(COMPLETED_RESPONSE)}::after { ${getBurstCss(burstImage)} }`);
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
 * Applies `overrides` on top of `base`. A preset in the overrides replaces the base values that the preset defines
 * (with its size multiplied by `presetSizeScale`), and the other override values replace those.
 */
function mergeExplosionSettings(base: ChatExplosionSettings, overrides: ChatExplosionSettings, presetSizeScale = 1): ChatExplosionSettings {
    const preset = overrides.preset ? Presets[overrides.preset] : undefined;
    const chatPreset = preset && withChatExplosions(preset);
    const presetSize = chatPreset?.["explosions.size"];
    const presetSettings: ChatExplosionSettings = chatPreset ? withoutUndefined({
        customExplosions: chatPreset["explosions.customExplosions"],
        backgroundMode: chatPreset["explosions.backgroundMode"],
        size: presetSize === undefined ? undefined : presetSize * presetSizeScale,
        offset: chatPreset["explosions.offset"],
        explosionOrder: chatPreset["explosions.explosionOrder"],
        duration: chatPreset["explosions.duration"],
        customCss: chatPreset["explosions.customCss"],
    }) : {};

    const merged: ChatExplosionSettings = { ...base, ...presetSettings, ...withoutUndefined(overrides) };
    // Like in the editor, an empty list falls back to the other explosions
    if (!merged.customExplosions?.length) {
        merged.customExplosions = presetSettings.customExplosions ?? base.customExplosions;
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
        if (!randomOrders.has(key)) {
            const shuffled = images.slice();
            for (let i = shuffled.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
            }
            randomOrders.set(key, shuffled);
        }
        urls = randomOrders.get(key);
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
 * @param position where the image is in its box. By default it is at the top left, like in the editor.
 */
function getImageCss(image: ResolvedImage, position?: string): string {
    const url = image.imageVariable ? `var(${image.imageVariable})` : cssUrl(image.urls[0]);
    return image.backgroundMode === "mask" ? objectToCssString({
        ["background-color"]: "currentColor",
        ["-webkit-mask-image"]: url,
        ["-webkit-mask-repeat"]: "no-repeat",
        ["-webkit-mask-position"]: position,
        ["-webkit-mask-size"]: "contain",
        filter: "saturate(150%)",
    }) : objectToCssString({
        ["background-image"]: url,
        ["background-repeat"]: "no-repeat",
        ["background-position"]: position,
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

/**
 * New chunks are rendered as new elements, so @starting-style makes each one jolt (translate) and flash (filter)
 * from its starting style into place.
 */
function getEntryTransitionCss(joltDistance: number, flash: ChatFlashSettings | undefined): string {
    const transitions: string[] = [];
    const startingStyle: { [key: string]: string } = {};

    if (joltDistance > 0) {
        transitions.push(`translate ${JOLT_DURATION}ms ease-out`);
        startingStyle.translate = `${joltDistance}px -${joltDistance}px`;
    }

    if (flash) {
        const duration = toNumber(flash.duration, DEFAULT_FLASH.duration);
        transitions.push(`filter ${duration}ms ease-out`);
        startingStyle.filter = `brightness(${toNumber(flash.brightness, DEFAULT_FLASH.brightness)}) drop-shadow(0 0 ${toNumber(flash.glow, DEFAULT_FLASH.glow)}px ${flash.color ?? DEFAULT_FLASH.color})`;
        // Custom starting styles fade out over the same duration
        for (const [property, value] of Object.entries(flash.customCss ?? {})) {
            if (typeof value === "string" || typeof value === "number") {
                transitions.push(`${property} ${duration}ms ease-out`);
                startingStyle[property] = String(value);
            }
        }
    }

    if (!transitions.length) {
        return "";
    }

    return `transition: ${transitions.join(", ")}; @starting-style { ${objectToCssString(startingStyle)} }`;
}

/**
 * A burst over the end of the completed response, centered horizontally. Nothing below the response can be seen, so
 * the image sits at the bottom of its box, just below the last line. The pseudo element only exists once the
 * response completes, so @starting-style plays the grow-and-fade transition once.
 */
function getBurstCss(image: ResolvedImage): string {
    const growAndFade: Motion = {
        transitions: [`opacity ${BURST_DURATION}ms ease-in`, `transform ${BURST_DURATION}ms cubic-bezier(0.1, 0.8, 0.2, 1)`],
        starting: { opacity: 1, transform: "scale(0.2)" },
        final: { opacity: 0, transform: "scale(1.5)" },
    };

    return objectToCssString({
        content: '""',
        display: "block",
        position: "relative",
        width: `${image.size}ch`,
        height: `${image.size}rem`,
        // Overlap the end of the response without taking up space
        margin: `calc(1em - ${image.size}rem) auto -1em`,
        ["z-index"]: 2,
        ["pointer-events"]: "none",
        // Grow from the middle of the image, which is about as tall as the box is wide
        ["transform-origin"]: `50% calc(100% - ${image.size / 2}ch)`,
    }) + " " + getImageCss(image, "center bottom") + " " + objectToCssString(image.customCss) + " " + getMotionCss(growAndFade);
}

// CSS that moves an explosion relative to the cursor
const PLACEMENT_PROPERTIES = ["position", "inset", "top", "right", "bottom", "left", "margin", "margin-top", "margin-right", "margin-bottom", "margin-left"];

function withoutPlacementCss(css: { [key: string]: string } | undefined): { [key: string]: string } {
    const result: { [key: string]: string } = {};
    for (const [property, value] of Object.entries(css ?? {})) {
        if (!PLACEMENT_PROPERTIES.includes(property.trim().toLowerCase())) {
            result[property] = value;
        }
    }
    return result;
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

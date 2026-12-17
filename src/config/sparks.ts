import { ThemeConfig } from './config';

const PALETTE = ['#fff6a8', '#ffd23f', '#ff9f1c', '#ff5d8f', '#7cf7ff'];

/**
 * Creates an animated SVG of colorful sparks that fly out from the center on staggered, overlapping cycles,
 * so it looks like a continuous stream of sparks no matter when it starts playing.
 * A fixed seed keeps the image the same between runs.
 */
function createSparks(seed: number, count: number): string {
    let state = seed;
    const random = () => (state = (state * 16807) % 2147483647) / 2147483647;

    const particles: string[] = [];
    for (let i = 0; i < count; i++) {
        const angle = random() * Math.PI * 2;
        const distance = 25 + random() * 22;
        const duration = (0.45 + random() * 0.35).toFixed(2);
        const begin = (-random() * 0.8).toFixed(2);
        // Bias the sparks upwards a little, like the other presets
        const x = (50 + Math.cos(angle) * distance).toFixed(1);
        const y = (50 + Math.sin(angle) * distance - 6).toFixed(1);
        const animate = (attribute: string, values: string) =>
            `<animate attributeName="${attribute}" values="${values}" dur="${duration}s" begin="${begin}s" repeatCount="indefinite"/>`;
        particles.push(
            `<circle cx="50" cy="50" r="2.6" fill="${PALETTE[i % PALETTE.length]}">` +
            animate("cx", `50;${x}`) + animate("cy", `50;${y}`) + animate("r", "3;0.4") + animate("opacity", "1;0") +
            `</circle>`);
    }

    const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
        `<defs><filter id="glow"><feGaussianBlur stdDeviation="1.2" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>` +
        `<g filter="url(#glow)">${particles.join("")}</g></svg>`;

    return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

export const Sparks: ThemeConfig = {
    "shake.enable": true,
    "explosions.enable": true,
    "explosions.maxExplosions": 1,
    "explosions.size": 6,
    "explosions.frequency": 2,
    "explosions.explosionOrder": 'random',
    "explosions.gifMode": 'continue',
    "explosions.duration": 1000,
    "explosions.offset": 0.35,
    // The sparks have their own colors, so they are shown as an image rather than used as a mask
    "explosions.backgroundMode": 'image',
    "explosions.customExplosions": [
        createSparks(7, 18),
    ],
}

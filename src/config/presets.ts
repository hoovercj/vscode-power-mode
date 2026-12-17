import { ThemeConfig } from './config';
import { Particles } from './particles';
import { Fireworks } from './fireworks';
import { Flames } from './flames';
import { Magic } from './magic';
import { Clippy } from './clippy';
import { SimpleRift, ExplodingRift } from './rift';
import { Sparks } from './sparks';

// The built-in presets, by their "powermode.presets" value
export const Presets: { [key: string]: ThemeConfig } = {
    fireworks: Fireworks,
    particles: Particles,
    flames: Flames,
    magic: Magic,
    clippy: Clippy,
    ["simple-rift"]: SimpleRift,
    ["exploding-rift"]: ExplodingRift,
    sparks: Sparks,
};

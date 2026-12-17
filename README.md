# VSCODE POWER MODE!!!

Power Mode is one of the most requested extensions for VS Code. Unfortunately, they said it couldn't be done...

![not-implementable](images/not-implementable.png)

However, after seeing [this list](https://github.com/codeinthedark/awesome-power-mode) and realizing that VS Code was the only modern editor without it, I knew I had to try. I couldn't let VS Code live in the shadow of its big brother or Atom.

I present you, VSCODE POWER MODE!!! (now with atom-like explosions and an improved combo meter!)

![demo](images/demo-v3.gif)

## Features:
* NEW: POWERFUL Combo Meter!
* NEW: Power Mode for AI chat responses as they stream in
* Strong default settings
* Easily choose from a variety of [built-in effects](#choose-your-explosions) including explosions, interdeminsional portals, and clippy. Or quickly edd your own!
* Extremely Customizable -- 20+ settings to get exactly the experience you want

![settings](images/settings.png)

## Get started

* Enable in the settngs UI, or edit the JSON file directly to add `"powermode.enabled": true`
* Enjoy the default experience, or choose from a set of built-in effects
* Enable/Disable via a command
* Customize the experience using the [advanced settings](#advanced-settings)
* Find more effects or share your own on [here](https://github.com/hoovercj/vscode-power-mode/issues/1).

## Known Issues

They weren't **completely** wrong when they said it can't be done. VS Code does not expose the DOM as part of the API. Instead this extension relies on using TextEditorDecorations to set css properties for ranges in the editor. This has a few limitations:
* The cursor doesn't move with the text as it shakes when using `powermode.shake.legacyMode`
* The combo meter moves off the screen when the editor has long lines unless "word wrap" is enabled
* There are (literal) edge cases when typing in the first or last lines of the editor
* Gifs must be used instead of CSS animations for the particles/explosions

## Choose Your Explosions:
You can choose explosions with a single setting: `powermode.presets`. Check out the options below
(note: it looks better IRL than in these gifs):

### Particles (Default)

![particles](images/demo-presets-particles.gif)

### Rift (Simple)

![simple rift](images/demo-presets-simple-rift.gif)

### Rift (Exploding)

![exploding rift](images/demo-presets-exploding-rift.gif)

**Note:** If your code becomes hard to read, you may need to set `editor.lineHighlightBackground` in your user or workspace settings. For example, if your theme is `Default Dark+`, try:

```
"editor.lineHighlightBackground": "#1E1E1EAA"
```

### Fireworks

![fireworks](images/demo-presets-fireworks.gif)

### Flames

![flames](images/demo-presets-flames.gif)

### Magic

![magic](images/demo-presets-magic.gif)

### Clippy

![clippy](images/demo-presets-clippy.gif)

### Sparks

Colorful, glowing sparks. Especially well suited to [chat](#chat).

## Chat:
Power Mode also comes to AI chat responses (in the Chat view, Quick Chat and the Agents window). As a response streams in, explosions follow whatever it is doing (thinking, running tools or writing text), every new chunk of text and every new tool call jolts into place with a flash, and a burst celebrates when the response completes.

By default, chat uses the same explosions as the editor, so your preset and custom explosions apply in both places. Each part can be turned `off` or customized with an object:

```jsonc
// Use different explosions in chat. Fields that aren't set use the editor's values.
"powermode.chat.explosions": { "preset": "sparks", "size": 5 },
// The burst uses the chat explosions, three times bigger, unless it is customized
"powermode.chat.completionBurst": { "customExplosions": ["https://example.com/confetti.gif"], "backgroundMode": "image", "size": 14 },
"powermode.chat.flash": { "color": "#7cf7ff", "brightness": 1.8, "glow": 8, "duration": 400 },
```

* `powermode.chat.enabled`: Turn off all chat effects
* `powermode.chat.explosions`: `editor` (the default), `off`, or an object with the fields `preset`, `customExplosions`, `backgroundMode`, `size`, `offset`, `explosionOrder`, `duration` and `customCss`
* `powermode.chat.completionBurst`: `on` (the default), `off`, or an object with the same fields as `powermode.chat.explosions` except `duration`
* `powermode.chat.flash`: `on` (the default), `off`, or an object with the fields `color`, `brightness`, `glow` (in pixels), `duration` (in milliseconds) and `customCss` (styles that new text starts with and fades from)
* `powermode.chat.followActivity`: Set to `false` to only show explosions at the text, and not next to the progress indicator or tool calls while a response thinks or runs tools
* The jolt follows `powermode.shake.enabled` and `powermode.shake.intensity`

Chat effects are drawn with CSS while the response streams, so there is no combo in chat, and the settings that depend on keystrokes (`frequency`, `maxExplosions` and `gifMode`) only apply in the editor. Chat effects are disabled when your operating system is set to reduce motion.

Like in the editor, an explosion appears with every change (a new chunk of text, a new tool call, the response starting to think, or its progress label changing) and lasts for its `duration`, so when nothing changes for a while, there are no explosions. Chat explosions last twice as long as in the editor unless you set `duration` in `powermode.chat.explosions`. The explosions of earlier paragraphs, list items and tool calls finish while the next ones start, so several can be seen at once. When there are several explosion images, they take turns by position (in a random order with `"explosionOrder": "random"`), and explosions are mirrored, resized and moved a little by position, so the ones seen together don't look the same. When a response completes, its last explosion stays for its duration. With a duration of `0` (like the Clippy preset), it stays with the latest response for good.

Explosions are placed in chat the same way as in the editor, with one difference: while a response streams, the text being written is at the bottom of the chat, which cuts off anything below it, so explosions are raised if needed to keep them from reaching more than about a line below the text. Explosions inside code blocks are cut off at the edges of the block. The completion burst is centered over the end of the response, so it ignores `customCss` that moves the editor's explosions (like `top` and `margin-left`) unless you set `customCss` on the burst itself.

## Advanced Settings:
Power Mode should work great right out of the box, but if it doesn't I've tried to make it as configurable as possible. Tweak the settings for performance or for fun. From doge to clippy, the only limit is your imagination. Some of the options are explained below:

* `powermode.shake.enabled`: Uncheck this to disable screen shaking entirely
* `powermode.shake.legacyMode`: Use the original screen shake, which shakes the text by changing the spacing of every line, instead of moving the whole text area
* `powermode.combo.location`: Control where the combo counter appears
* `powermode.combo.counterThreshold`: Hide the combo counter and timer until your combo reaches this number, so small edits and stray keystrokes don't show them
* `powermode.combo.legacyMode`: Use the original combo meter in the editor, which is redrawn on every animation frame, instead of the animated image that is only redrawn when the combo changes
* `powermode.explosions.customExplosions`: Choose your own explosions with base64 encoded gifs or full web URLs (i.e. "data:image/gif;base64,1337GIF", "https://coolgif.io"). **NOTE:** Security precautions in the browser engine prevent referencing local files, so for offline-support, please base64 encode the gif.
* `powermode.explosions.backgroundMode`: `mask` will use the gif as a mask, letting the shape of the gif through with the color of the text. `image` will use the gif itself as the background.
![mask](images/demo-mask-fireworks.gif)
* `powermode.explosions.gifMode`: `restart` will restart a gif each time it is displayed, `continue` will play the gif from the place it stopped. `continue` is particularly useful when you only have 1 visible gif, `restart` is useful when you have multiple, but may reduce performance.
* `powermode.explosions.maxExplosions`: Reducing this will reduce the number of explosions rendered at once.
* `powermode.explosions.explosionFrequency`: Increasing this will increase the number of keystrokes between explosions. It means that there will be gaps between explosions as you type but may help performance.
* `powermode.explosions.customExplosions`: Provide your own gifs to use (And share them [here](https://github.com/hoovercj/vscode-power-mode/issues/1))
* `powermode.explosions.customCss`: Changes the CSS applied to the "after" pseudoelement. You can experiment with ways to make it look or perform better.
* `powermode.explosions.explosionOrder`: `sequential` will cycle through explosions in order, `random` will pick one randomly, and providing a number will select the explosion at that (zero-based) index in the list of explosions.

## Help Wanted:
If you can provide some lightweight, attractive gifs that improve how power mode looks and performs, I would be happy to include them! Share them [here](https://github.com/hoovercj/vscode-power-mode/issues/1).

## Acknowledgements:
* Thanks to [@ao-shen](https://github.com/ao-shen) for insight into animating size and colors for the combo-meter
* Thanks to [@RPuffer](https://github.com/RPuffer) for providing the incredible gifs added in version 2.1
* Thanks to [@darkvertex](https://github.com/darkvertex) for providing the awesome gifs added in version 2.0
* Thanks to [@horvay](https://github.com/horvay) for giving me ideas to get around the limitations I had in v0.0.1

## Changelog:
- v3.1.0
  - Fix the combo meter appearing at the end of the first line and covering code in VS Code 1.88+ ([#112](https://github.com/hoovercj/vscode-power-mode/issues/112), [#113](https://github.com/hoovercj/vscode-power-mode/issues/113))
  - Fix the combo meter flickering while typing ([#101](https://github.com/hoovercj/vscode-power-mode/issues/101)), with thanks to [@ao-shen](https://github.com/ao-shen)
  - Only count typing in the active editor. Output panel logs and changes made by other extensions no longer trigger Power Mode ([#37](https://github.com/hoovercj/vscode-power-mode/issues/37), [#116](https://github.com/hoovercj/vscode-power-mode/issues/116))
  - Fix explosions disappearing when `powermode.explosions.customExplosions` is set to an empty list. The preset's explosions are now used instead ([#93](https://github.com/hoovercj/vscode-power-mode/issues/93), [#129](https://github.com/hoovercj/vscode-power-mode/issues/129))
  - Keep the combo meter from being hidden behind sticky scroll ([#105](https://github.com/hoovercj/vscode-power-mode/issues/105))
  - Add `powermode.combo.counterThreshold` to hide the combo counter and timer until a combo is reached ([#128](https://github.com/hoovercj/vscode-power-mode/issues/128)), with thanks to [@aantron](https://github.com/aantron)
  - New screen shake that moves the whole text area, so the cursor moves along with the text and large files no longer slow it down. The original shake is available with `powermode.shake.legacyMode`
  - New combo meter that is drawn as an animated image instead of being redrawn on every animation frame, which makes typing much faster. The original combo meter is available with `powermode.combo.legacyMode`
  - Power Mode for AI chat responses as they stream in, customizable with the new `powermode.chat.*` settings
  - Add the `sparks` preset
- v3.0.1
  - Fix bug where combo meter scrolls with the page
- v3.0.0
  - Added an improved combo meter!
  - Added commands to enable/disable Power Mode
  - Reorganized and renamed the settings to make it much easier to configure from the settings UI. Old settings will be automatically migrated after updating
  - Effects now work without "render whitespace" enabled
  - Bug fixes, with thanks to [@Thertzlor](https://github.com/Thertzlor) and [@hyprhare](https://github.com/hyprhare) for their contributions
- v2.2.0
  - Added `powermode.enableStatusBarComboCounter` and `powermode.enableStatusBarComboTimer` to toggle status bar items
  - Added new presets
  - Bug fixes
- v2.1.0
  - Fixed [#20](https://github.com/hoovercj/vscode-power-mode/issues/20) (Thanks @kirkone)
- v2.0.0
  - Added `powermode.presets` to choose between different built-in explosion sets
  - Added `powermode.backgroundMode` to allow 'atom like' explosions (explosions that match the color of the text being typed)
  - Breaking: Removed `powermode.legacyMode`
  - Breaking: Renamed `powermode.explosionMode` to `powermode.explosionOrder`
  - Breaking: Removed `powermode.settingSuggestions`
- v1.2.1
  - Remove intellisense for CSS configuration due to this [issue](https://github.com/Microsoft/vscode/issues/31932#issuecomment-326341653)
- v1.2.0
  - Suggest configurations in settings.json
- v1.1.0
  - Configure explosion duration
  - Configure explosion "mode": random, sequential, or a specific explosion
  - Reduce default "max explosions" from 5 to 1
- v1.0.0
  - True power mode! Explosions now extend outside the boundaries of a letter
  - Eliminated two of the default explosions that didn't look good when expanded
  - Added new explostion configuration options (explosion number, size, and frequency)
  - Added a Legacy Mode configuration option
  - Shake now resets after 1 second without typing (Thanks @horvay)
- v0.0.1
  - Initial release
  - Explosions work, but limited to size of characters

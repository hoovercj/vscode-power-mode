# VSCODE POWER MODE!!!

Power Mode is one of the most requested extensions for VS Code. Unfortunately, they said it couldn't be done...

![not-implementable](images/not-implementable.png)

However, after seeing [this list](https://github.com/codeinthedark/awesome-power-mode) and realizing that VS Code was the only modern editor without it, I knew I had to try. I couldn't let VS Code live in the shadow of its big brother or Atom.

I present you, VSCODE POWER MODE!!! (now with atom-like explosions, an improved combo meter, and AI chat!)

![demo](images/demo-v3.gif)

## Features:
* NEW: Power Mode for AI chat!
* POWERFUL Combo Meter!
* Strong default settings
* Easily choose from a variety of [built-in effects](#choose-your-explosions) including explosions, interdeminsional portals, and clippy. Or quickly add your own!
* Extremely Customizable -- 20+ settings to get exactly the experience you want

![settings](images/settings.png)

## Get started

* Enable in the settngs UI, or edit the JSON file directly to add `"powermode.enabled": true`
* Enjoy the default experience, or choose from a set of built-in effects
* Enable/Disable via a command
* Customize the experience using the [advanced settings](#advanced-settings)
* Find more effects or share your own on [here](https://github.com/hoovercj/vscode-power-mode/issues/1).

## Support:
If this extension makes you (or your agent's) too powerful, consider sharing a little power with me!

<a href="https://ko-fi.com/K6C02CLQFK"><img height="36" src="https://storage.ko-fi.com/cdn/kofi2.png?v=3" alt="Buy Me a Coffee at ko-fi.com"></a>

## Known Issues

They weren't **completely** wrong when they said it can't be done. VS Code does not expose the DOM as part of the API. Instead this extension relies on using TextEditorDecorations to set css properties for ranges in the editor. This has a few limitations:
* The cursor doesn't move with the text as it shakes when using `powermode.shake.legacyMode`
* The combo meter moves off the screen when the editor has long lines unless "word wrap" is enabled
* There are (literal) edge cases when typing in the first or last lines of the editor
* Gifs must be used instead of CSS animations for the particles/explosions
* Chat effects rely on how VS Code draws the chat (which isn't part of the API), so a VS Code update could break them until Power Mode is updated. Chat itself will keep working
* Explosions get cut off at the edges of code blocks in chat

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

![sparks](images/demo-presets-sparks.gif)

## Chat:
Power Mode isn't just for typing anymore. Now your AI agent gets to feel the power too! As a response streams in, explosions follow along with whatever it's doing (thinking, calling tools, or writing) and every new bit of text pops in with a shake and a glow. It works in the Chat view, Quick Chat, and the Agents window.

![chat](images/demo-chat.gif)

By default, chat uses the same explosions as the editor, so whichever preset you pick comes along for the ride. Even Clippy!

![chat-clippy](images/demo-chat-clippy.gif)

Want something different in chat? Check out the `powermode.chat` settings in the [advanced settings](#advanced-settings).

## Advanced Settings:
Power Mode should work great right out of the box, but if it doesn't I've tried to make it as configurable as possible. Tweak the settings for performance or for fun. From doge to clippy, the only limit is your imagination. Some of the options are explained below:

* `powermode.shake.enabled`: Uncheck this to disable screen shaking entirely
* `powermode.shake.legacyMode`: Use the original screen shake from v3. It's slower in large files and the cursor doesn't move with the text
* `powermode.combo.location`: Control where the combo counter appears
* `powermode.combo.counterThreshold`: Hide the combo counter and timer until you hit this combo
* `powermode.combo.legacyMode`: Use the original combo meter from v3. It's slower, but it's there if you miss it
* `powermode.explosions.customExplosions`: Choose your own explosions with base64 encoded gifs or full web URLs (i.e. "data:image/gif;base64,1337GIF", "https://coolgif.io"). **NOTE:** Security precautions in the browser engine prevent referencing local files, so for offline-support, please base64 encode the gif.
* `powermode.explosions.backgroundMode`: `mask` will use the gif as a mask, letting the shape of the gif through with the color of the text. `image` will use the gif itself as the background.
![mask](images/demo-mask-fireworks.gif)
* `powermode.explosions.gifMode`: `restart` will restart a gif each time it is displayed, `continue` will play the gif from the place it stopped. `continue` is particularly useful when you only have 1 visible gif, `restart` is useful when you have multiple, but may reduce performance.
* `powermode.explosions.maxExplosions`: Reducing this will reduce the number of explosions rendered at once.
* `powermode.explosions.explosionFrequency`: Increasing this will increase the number of keystrokes between explosions. It means that there will be gaps between explosions as you type but may help performance.
* `powermode.explosions.customExplosions`: Provide your own gifs to use (And share them [here](https://github.com/hoovercj/vscode-power-mode/issues/1))
* `powermode.explosions.customCss`: Changes the CSS applied to the "after" pseudoelement. You can experiment with ways to make it look or perform better.
* `powermode.explosions.explosionOrder`: `sequential` will cycle through explosions in order, `random` will pick one randomly, and providing a number will select the explosion at that (zero-based) index in the list of explosions.
* `powermode.chat.enabled`: Uncheck this to disable the effects in chat entirely
* `powermode.chat.explosions`: `matchEditor` uses the same explosions as the editor, `off` disables them, and the name of a preset (i.e. `sparks`) uses that preset in chat. To tweak them, provide an object with any of the explosion settings. It starts from the editor's explosions (i.e. `{ "size": 5 }`), or from a preset if you include one (i.e. `{ "preset": "sparks", "size": 5 }`). Explosions last twice as long in chat unless you set a `duration`
* `powermode.chat.glow`: `on` makes text glow while it's being written, cycling through the colors of your theme's syntax highlighting, and `off` disables it. You can also customize it with an object (i.e. `{ "colors": ["#ff00ff", "#00ffff"], "cycle": 800, "cycleLimit": 3600, "brightness": 1.25, "size": 8, "duration": 1500 }`). `cycleLimit` is how many seconds the glow keeps cycling through the colors in a single response
* `powermode.chat.textOnly`: Check this to only show effects on the text of responses, and not on tool calls or while your agent is thinking

## Help Wanted:
If you can provide some lightweight, attractive gifs that improve how power mode looks and performs, I would be happy to include them! Share them [here](https://github.com/hoovercj/vscode-power-mode/issues/1).

## Tests:
Power Mode relies on VS Code's internals, so a new version of VS Code can break it without warning. To catch that early, [smoke tests](.github/workflows/smoke.yml) run every week against VS Code Insiders and open an issue when something breaks.
* `npm test` runs the extension tests
* `npm run test:smoke` launches VS Code, types in an editor and streams a chat response, and checks that the explosions, combo meter, shake, and chat effects all show up. Add `-- --vscode insiders` to test against Insiders

## Acknowledgements:
* Thanks to [@ao-shen](https://github.com/ao-shen) for insight into animating size and colors for the combo-meter, and for fixing the combo meter flickering
* Thanks to [@aantron](https://github.com/aantron) for the combo counter threshold
* Thanks to [@RPuffer](https://github.com/RPuffer) for providing the incredible gifs added in version 2.1
* Thanks to [@darkvertex](https://github.com/darkvertex) for providing the awesome gifs added in version 2.0
* Thanks to [@horvay](https://github.com/horvay) for giving me ideas to get around the limitations I had in v0.0.1

## Changelog:
- v4.0.1
  - Added a link to support Power Mode on Ko-fi
- v4.0.0
  - Added Power Mode for AI chat! Explosions follow along as responses stream in to the Chat view, Quick Chat, and the Agents window, and new text glows with the colors of your theme
  - Added the `sparks` preset
  - Added a new screen shake that moves the cursor along with the text and is much faster in large files. Use `powermode.shake.legacyMode` to get the old one back
  - Added a new, much faster combo meter. Use `powermode.combo.legacyMode` to get the old one back
  - Added `powermode.combo.counterThreshold` to hide the combo counter until you've built up a combo ([#128](https://github.com/hoovercj/vscode-power-mode/issues/128)), with thanks to [@aantron](https://github.com/aantron)
  - Fixed the combo meter covering code in VS Code 1.88+ ([#112](https://github.com/hoovercj/vscode-power-mode/issues/112), [#113](https://github.com/hoovercj/vscode-power-mode/issues/113))
  - Fixed the combo meter flickering ([#101](https://github.com/hoovercj/vscode-power-mode/issues/101)), with thanks to [@ao-shen](https://github.com/ao-shen)
  - Fixed the combo meter hiding behind sticky scroll ([#105](https://github.com/hoovercj/vscode-power-mode/issues/105))
  - Fixed output logs and other extensions triggering Power Mode ([#37](https://github.com/hoovercj/vscode-power-mode/issues/37), [#116](https://github.com/hoovercj/vscode-power-mode/issues/116))
  - Fixed explosions disappearing when `powermode.explosions.customExplosions` is empty ([#93](https://github.com/hoovercj/vscode-power-mode/issues/93), [#129](https://github.com/hoovercj/vscode-power-mode/issues/129))
  - Breaking: Requires VS Code 1.82 or newer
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

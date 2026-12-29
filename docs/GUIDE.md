# User guide

Shortcuts are written for macOS, with the Windows keys beside them. On Windows, read ⌘ as Ctrl.

| | Windows | macOS |
|---|---|---|
| Quick Search | Ctrl+Alt+Space | ⌥Space |
| Repeat Last | Ctrl+Alt+Shift+Space | ⌥⇧Space |
| Quick Download Video, Audio, window | Alt+Shift+V, A, D | ⌥⇧V, A, D |
| Favorite in Quick Search | Ctrl+F | ⌃F |
| Downloader history | Ctrl+H | ⌘Y |

Windows reserves Alt+Space for the window menu, so Quick Search does not use it there.

## Quick Search

Select one or more clips, press **⌥Space**, type a few letters and press **Return**. The window closes and the keyboard is back in Premiere.

That is all you need. The rest is there when you want it.

| Key | Action |
|---|---|
| ⌥Space | Open or close the search window (Premiere must be in front) |
| ⌥⇧Space | Repeat Last: apply the last item again to the selected clips, without opening the window |
| Return, or double-click | Apply. For a transition, apply it at the end of the clip |
| ⇧Return | Apply a transition at the start of the clip |
| ↓ in the empty field | Show recent items and favorites |
| ↑ ↓, Page Up, Page Down | Move through the results |
| ⌘K, or right-click | Actions: favorite, alias, folder |
| ⌃F | Add or remove a favorite |
| ⌘Z in the empty field | Undo the last Quick Search action |
| ⌘, | Settings |
| Esc | Close |

- **Short searches.** `gb` finds Gaussian Blur, `trns` finds Transform. English effect names work in any Premiere language.
- **Filters.** Start with `p:` presets, `v:` video effects, `a:` audio effects, `t:` transitions or `c:` commands. Tab switches between them.
- **Aliases.** Give any item a short name, such as `zi` for your zoom in preset. The alias follows the preset if you rename it. If the preset is deleted, the alias says so and never applies something else.
- **Ranking.** Items you use often rise in the results. Exact names and aliases always come first. You can turn this off.
- **Commands.** Type `undo`, `repeat`, `refresh`, `settings` or `about`.
- **Settings.** Shortcuts, window position, animations, visible results, closing after applying, ranking, aliases and extra preset files.
- **If ⌥Space does not work**, open **Window > Extensions > Orsted Quick Search** and press ⌘, to choose another shortcut. Shortcuts used by Premiere are refused. Some, such as ⌥⌘Space, belong to macOS and never reach Quick Search.
- Your presets are read from your Premiere profile and never modified. New presets appear after Premiere saves them to disk, which it does on its own schedule.
- If something cannot be applied, a short message says why. It does not take the keyboard.

### Limits

- Premiere has no command for applying a saved preset. Quick Search adds the same effects and writes the same values and keyframes. Eased curves are written as one keyframe per frame.
- Presets with text or shapes, masks, Lumetri curves, LUTs or looks, animated colors, or a disabled effect are listed with the reason and are not applied.
- Animated presets are not applied to clips with changed speed.
- Undo from Quick Search removes a preset in one step, and you can go back several actions. With ⌘Z in Premiere, a preset can take several presses.
- Some actions cannot be undone from Quick Search after later edits to the same clip. It says so, and you can use ⌘Z in Premiere.
- A key pressed in the first instant after the shortcut, under 15 ms, can still go to Premiere.
- Effects, transitions and removal use Premiere's QE scripting interface, which Adobe does not document. A Premiere update can break it.

## Downloader

Copy a link from YouTube, TikTok or Instagram, go back to Premiere and press **⌥⇧V**. Keep editing. The video is downloaded, converted if Premiere needs it, saved next to your project and imported.

| Key | Action |
|---|---|
| ⌥⇧V | Quick Download Video: download the copied link without opening the window |
| ⌥⇧A | Quick Download Audio: same, for sound only |
| ⌥⇧D | Open or close the window |
| Return | Download |
| ⌘Y | History |
| ⌘, | Settings |
| Esc | Close. Downloads continue |

- **Links.** Public YouTube videos and Shorts, TikTok videos, Instagram Reels and video posts. Short and mobile links work. Paste several links at once to make a list.
- **Video.** MP4 (H.264), ProRes MOV or the original format, from 480p to the best available. H.264 sources are not converted again. Nothing is enlarged. If a size does not exist, the window says which one is used.
- **Audio.** WAV at 48 kHz, MP3, M4A or the original format. WAV avoids playback problems, but it does not improve the original sound.
- **Trim.** Click the scissors and set the start and end, such as `1:23` or `0:01:23.5`. `HH:MM:SS:FF` works when the frame rate is known. When the source allows it, only that part is downloaded.
- **Files.** Saved in `Orsted Media/Video` and `Orsted Media/Audio` next to your project. Without a saved project, they go to your custom folder or to `Downloads/Orsted`, and the message says so. Existing files are never replaced.
- **Premiere.** Files go to the **Orsted Downloads** bin of the project that was active when the download started. You can choose the selected bin or another one. The timeline is never changed.
- **If Premiere is closed**, the download finishes and waits. Open the Downloader next time to import it.
- **Playlists and profiles** always ask before adding their items, 100 at most.
- **Download only media you own or have permission to use.**

### Limits

- Private, paid, age-restricted, region-locked, live and protected media are not downloaded. Orsted never asks for accounts or cookies.
- The sites change often. When one stops working, open Settings > Advanced and click **Update**. It installs the latest yt-dlp after checking its hash and testing it, and keeps the current version if the test fails.
- Instagram offers its best quality in VP9, which has to be converted. That takes about a third of the video's duration.
- YouTube's AAC sound starts about 36 ms later than its Opus sound. If you download the video and, separately, a WAV of the same link, they can be one or two frames apart.
- If Premiere refuses a file, it shows its own message. Close it to continue.

## Curves

Open it from **Window > Extensions > Orsted Curves**.

1. Select one clip that has two keyframes, and put the playhead between them.
2. Draw the curve, or choose a preset.
3. Click **Apply**. To try another curve, choose it and click **Apply** again. **Restore** takes the curve off.

A curve changes only how the value travels between your two keyframes. The keyframes stay as they are.

| Action | How |
|---|---|
| Bend the curve | Drag the line, one of its ends, or a handle |
| Save the curve | Click **+** in the strip. Right-click the saved curve to rename it |
| Keep one direction | ⇧ while you drag |
| Move one handle without the other | ⌥ while you drag |
| Mirror the handles | ⌘ while you drag |
| Add a point | Double-click the curve |
| Delete a point | Select it and press Delete |
| Apply | Return, with the panel in use |
| Cancel a drag | Esc |
| Copy, paste, CSS, save | Right-click the graph |
| Overshoot, frequency, strength, exact numbers | Click the name of the curve |

- **The square.** It goes from the first keyframe to the second, and it never moves. Drag above or below it to go past a value and come back. A handle that leaves the panel waits at its edge. To the left and right, the handle can leave but the line stops at the side, because the movement cannot go back in time.
- **More than one property.** When the clip has keyframes at the same times in several properties, choose one or more of them. Nothing is chosen for you.
- **Library.** The button with four squares opens all presets and your own curves, with folders, favorites, import and export. The strip has your own curves first, then your favorite presets and four others.
- **Precision.** **Automatic** writes as few keyframes as it can without a visible difference. **⋯ > Every Frame** writes one per frame.

### Limits

- Release candidate. Tested in Premiere Pro 2026 on macOS, and not yet in Premiere Pro on Windows or in earlier versions.
- **⌘Z in Premiere does not undo a curve.** Premiere does not record these changes, so ⌘Z undoes what you did before. Use **Restore**.
- Restore works while the keyframes are the ones that Curves wrote. If you change them by hand, Curves says so and changes nothing. Remove the points between your two keyframes to start again.
- A copy or a part of a cut clip asks before it uses the curve of the original.
- Clips with changed speed, reversed clips and Hold keyframes are not changed. A Position path that bends must be set to **Spatial Interpolation > Linear** first.
- One clip at a time. Premiere does not tell extensions which keyframes are selected, so the playhead chooses the pair.
- Opacity stops at 0 and 100, also with a curve that goes beyond.

## Tracker

1. Select one video clip and set Scale the way you want.
2. Open **Window > Extensions > Orsted Tracker**, and click the target in the preview.
3. Click **Track**, check the result, then click **Apply**.

If the target is lost, go to the alert, click the target again and click **Fix**. If you change the zoom later, click **Apply** again. **Revert** brings back the Position you had before.

### Nested sequences

Select the nest in the timeline and track it like any other clip. Premiere Pro first renders the part that you use, once, and shows the progress. You can cancel it.

- Everything inside is read as it appears: zooms, effects, changed speed, reversed clips, cuts, titles and other nests.
- Render time depends on what is inside. Reversed clips can take much longer than the rest.
- If you change something inside the nest, reload the clip in the panel and track again.
- A nest can have up to 3600 frames, such as one minute at 60 frames per second. Trim it in the timeline if it is longer.

A clip with changed speed, a reversed clip, or one with an effect that moves or bends the image cannot be tracked directly. Nest it with **Clip > Nest**, and track the nest.

Not supported yet: multi-camera clips.

### Zoom in the preview

| Do | To |
|---|---|
| Scroll, or pinch on the trackpad | Zoom at the cursor, up to 3200% |
| Hold **Space** and drag, or drag with the middle mouse button | Move the picture |
| Click the percentage | Choose a zoom |
| **Fit**, or double-click the percentage | Show the whole frame |

100% is the whole frame in the panel. The zoom only changes what you see: marks, tracking and keyframes are always in the pixels of the clip. While zoomed, the frame where you stop is read again from the clip with all of its detail. If you were working in the timeline, click the panel once before you use Space.

The panel opens the selected clip when you click the panel. In the background it does nothing. The preview images of a clip are deleted when you open another one or close the panel. **Clear Cache**, at the top, deletes all of them at any time. Your tracks are kept.

### Captions that follow a player

1. Write the captions in Premiere Pro with your own preset, and cut them where the speech changes.
2. Select all of them in the timeline and click the Tracker panel. The clip under them opens.
3. Click the player and click **Track**. Only the part under the captions is analyzed.
4. The captions appear in the preview, above the player. Drag them where you want, or drag a corner to change the size.
5. Click **Apply Attachment**. All of them are attached at once.

- **Size follows distance** makes them grow when the player gets closer. **Amount** says how much.
- **Keep inside the frame** stops them at the edges of the picture.
- The words, the style and the cuts stay as they are, and you can go on editing them.
- For another player, select the other captions, and use **Frame the Target > New target**.
- If the path was saved by an older version, click **Measure Distance** once.

### Attach something to the target

1. Track the target as above. **Start** and **End** choose the part of the clip.
2. Click **Attach to Track**, then **Selected Texts**, **New Text**, **Image** or **Existing Layer**.
3. Drag the element to its place. The corners change the size and the round handle above turns it. It keeps that distance to the target in every frame.
4. Press play in the panel to see it, then click **Apply Attachment**.

- **Selected Texts:** see [Captions that follow a player](#captions-that-follow-a-player).
- **New Text:** edit the words and the style in Premiere Pro whenever you want. It keeps following. The preview of the panel goes on showing the words that you attached.
- **Image:** choose a file or drop it on the panel. WebP images, and photos that the camera saved turned, are copied as PNG to the folder **Orsted Tracker Media** next to the project.
- **Existing Layer:** select the layer in the timeline or choose it in the list. The distance is taken from the frame in which you chose it. **Use This Frame** takes it from the frame on screen. If the layer already moves, choose between keeping its movement and replacing it.
- Attach as many elements as you want to the same track. Click a name under **Attached** to move it again, or **×** to remove it. A layer that existed before goes back to its position.
- If you change the zoom, the framing or the track later, open **Attach to Track** and click **Update All**. For an existing layer, remove it from the list and attach it again.

The first click on the text selects all of it, so just type. If you clicked the timeline before, Premiere Pro keeps shortcuts such as Select All, Paste and Undo for the timeline, even while you type in the panel. The arrow keys also belong to Premiere Pro.

Only the position is followed. The size and the rotation of the target are not. In the preview, titles, graphics and videos that already exist appear as a point with their name.


## Launcher

- When a tool has an update, you see both versions and what is new. Open the notes to read all of them, or open the page on GitHub. Update when you want, or never.
- New Orsted tools appear by themselves, first in the list, marked **New**. If one needs a newer Launcher, it says so.
- When the Launcher has an update, it asks before replacing itself and opens again. If the new version does not open, the old one comes back.
- Without internet, the installed tools stay in the list and work as usual.
- **Install, Update, Repair, Uninstall** work on one tool at a time. **Update All** appears when more than one update is available, and leaves pinned and skipped versions alone.
- **⋯ > Versions** lists every version that can be installed on your computer, with its date, notes, required Premiere Pro version and known limits. Install an older one from there.
- **⋯ > Pin Version** keeps a tool at its version until you unpin it.
- **⋯ > Restore Version** puts back the version that was installed before the last change, without a download.
- Close Premiere Pro before updating or removing a tool. The Launcher asks you to when it is needed.
- **Settings > Saved packages > Clear** frees the space used by downloads and the previous versions. Installed tools are not changed.
- The tools do not need the Launcher to be open.

## Uninstall

Close Premiere Pro, open Orsted Launcher and click **Uninstall** next to each tool. Settings are kept unless you turn that off in the Launcher settings. Downloaded media, effects and keyframes in your projects stay as they are. Then remove the Launcher: on macOS, move it to the Trash; on Windows, use **Settings > Apps**.

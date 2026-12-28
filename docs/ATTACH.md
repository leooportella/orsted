# Attach to Track

How it works, what was measured and what it cannot do. For use, see [GUIDE.md](GUIDE.md).

## Parts

| File in `packages/tracker/extension` | What |
|---|---|
| `client/attach.js` | Interface, preview, positions, keyframes, the list of attached elements |
| `client/captions.js` | The geometry of the texts that are already in the timeline |
| `client/graphic.js`, `client/text.xml` | Build a Premiere Pro title with the chosen text |
| `client/fonts.js` | Lists the installed fonts by reading their files, on both systems |
| `host/hosted-cursor.jsx` | `create`, `layers`, `layer`, `inspect`, `ink`, `batch`, `putBack`, `rewrite`, `restore`, `erase`, `present`, `current` |

The tracking itself does not change. `server.py` has two additions: `pause`, which stops reading the clip while the panel is not in use, and `distance`, which returns the size measured by `distance.py` after the tracking. It only reads the result of the tracking, and the keyframes are the same with it.

## The path

The saved track goes through the smoothing that the engine already has, with the element in place of the camera. No new tracking is done. Each point is converted from the media to the sequence with the position, scale, rotation and anchor that the clip has in that frame. While the target is lost, the path goes in a straight line between the last and the next good point.

Only the frames needed to stay within 0.3 pixel become keyframes. After writing, the panel reads the values back. If any is more than 1 pixel away, it writes one keyframe per frame.

## Selected Texts

For texts that were written, styled and cut in the timeline before the tracking.

- Selecting them opens the clip under them. If it has no saved track, only the part under the texts is analyzed.
- The texts are read only while the panel is in use. With the timeline in use, the panel asks for a click, because reading a text moves the playhead for a moment.
- `ink` exports one frame of each text alone, with the other tracks hidden for a moment, and puts the tracks and the playhead back. The pictures go to the temporary folder and are deleted at once. On Windows, a folder without accents is preferred, and the public folder is used if the first one is refused. That gives the real picture for the preview and the real center of the letters, whatever the style.
- All of them go to the same place relative to the target, on one line, even if some have letters that go below it.
- Position and Scale of **Vector Motion** are written. The words, the style, the cuts and **Motion** are not touched. An animation that they already have is added to the track, or left out with **Keep their own movement**.
- **×** brings back the previous Position and Scale of each one.

### Size and distance

`distance.py` joins the height of the target in the masks of the tracking with the movement of its points between frames. A side view does not change the height, and the points carry the size through a partial occlusion. **Amount** is the exponent: at 100% a target twice as large gives a text twice as large, at 60% one 1.5 times as large. 100% in **Size** is the size of the text when the target has its median size.

In game footage the typical error was about 1%, with a worst case of 7%. While the target is completely hidden, the size is a guess and can be more than 28% off.

## New Text

Premiere Pro has no function to create a text with a script. It can import a Motion Graphics template, and a template made in Premiere Pro is a ZIP with a project in XML. The panel writes one with a single text and imports it. The result is a native text. This format is not documented by Adobe, so a future version could refuse it. In that case the panel removes what it created and says so.

The position goes to **Vector Motion**. **Motion** stays free for the editor.

## Existing layers

- Titles and graphics: Vector Motion, if it is not animated. Motion is not touched.
- Everything else: Position in Motion. An existing animation is read frame by frame and added to the track, so its keyframes are replaced by combined ones. The previous ones are saved, and **×** brings them back.

## Safety

- An element goes to the first free, unlocked track above the clip. If there is none, a track is added.
- After each step the other clips are compared with how they were. If something fails, the new element is removed.
- Not offered: locked tracks, adjustment layers, layers with changed speed, layers outside the tracked range.

## Not included

- **Size for New Text, Image and Existing Layer.** They follow the position only.
- **Rotation.** The engine does not measure it.
- Texts cut again after being attached keep their keyframes, but the new pieces are not in the list of the panel.
- Perspective and 3D.

## Accuracy

In Premiere Pro 26.0 on macOS, attached texts and images stayed within 0.8 pixel of the preview, in horizontal and vertical sequences. Other versions, and Premiere Pro on Windows, were not measured.

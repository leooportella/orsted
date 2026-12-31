# Changelog

Each tool has its own version. Dates and downloads are on the Releases page.

## 2026-12-31

### Orsted Curves 0.1.0-rc.6
- Fixed: **Apply** and **Restore** could take many seconds, mostly when one curve replaced another or the sequence had many clips. Curves now asks Premiere for much less.
- **Applied** appears as soon as the change is confirmed. When Premiere itself is busy, the panel says **Waiting for Premiere**.
- A change that waited too long in line is dropped, and is never written later.

## 2026-12-29

### Orsted Curves 0.1.0-rc.5
- New tool, as a release candidate. Drag the line, its ends or its handles to draw a curve, or choose one of 31 presets, and click **Apply** to use it between two keyframes.
- Apply another curve at any time. It takes the place of the one before, without extra keyframes. **Restore** takes the curve off and gives your keyframes back.
- Works with Position, Scale, Rotation, Opacity, Transform and other number controls, one at a time or together when their keyframes are at the same times.
- It changes only the keyframes that it made. If you edit them, or if the clip is a copy, it says so and changes nothing.
- Save a curve with one click. Your own curves come before the presets, with folders, favorites, import and export. Copy and paste a curve, also as CSS.
- Not tested in Premiere Pro on Windows yet.

## 2026-12-28

### Orsted Tracker 1.4.3
- Fixed: the error "Cannot read properties of null (reading 'lo')" on Mac and Windows. It appeared when a clip with a saved track got a new mark, and **Apply** was clicked before **Track**. The panel now asks for **Track**, and **Apply** waits for it.
- Fixed: two quick clicks on **Track** could stop the analysis with an error.
- The tracking and its keyframes are the same.

### Orsted Tracker 1.4.2
- Fixed: after **Attach** was used, selecting a text or a graphic in the timeline could move the playhead to the start of that text. The panel did this while it was only visible, not in use.
- Fixed: selecting another clip while the panel was in use could move the playhead to a position of the clip before.
- The panel now moves the playhead only when you use the panel. Selected texts are read when you click it.
- The tracking and its keyframes are the same.

## 2026-12-27

### Orsted Tracker 1.4.1
- Added interactive preview zoom and panning, making it easier to accurately select and track small objects.
- Scroll or pinch over the preview to zoom at the cursor, up to 3200%. Hold Space or the middle mouse button and drag to move. **Fit**, or a double-click on the percentage, shows the whole frame again.
- While zoomed, the preview shows the original frame with all of its detail. Only the frame where you stop is read.
- A tap on Space still plays the preview. It now starts when the key is released.
- The tracking and its keyframes are the same.

### Orsted Tracker 1.4.0
- **Nested sequences.** Select a nest and track it like any other clip. Zooms, effects, changed speed, reversed clips, cuts, titles and other nests inside it are read as they appear.
- Premiere Pro renders the used part of the nest once, to a temporary file, and shows its own progress window with Cancel. The project, the nest and its In and Out marks stay as they were.
- If the nest changes after it was read, Apply asks you to reload it instead of writing a path that no longer fits.
- **Clear Cache** deletes the rendered files too. The last three nests are kept while the panel is open.
- The messages about changed speed, reversed clips and effects that move the image say what to do: nest the clip and track the nest.
- The tracking and its keyframes are the same.

### Orsted Quick Search 0.4.1
### Orsted Downloader 0.2.2
### Orsted Launcher 0.5.1
- These work the same as the versions before them, and replace them.

## 2026-12-26, first public release

### Orsted Tracker 1.3.0
- **Attach to Track.** After tracking, choose Selected Texts, New Text, Image or Existing Layer, and place it in the preview. It follows the target.
- **Selected Texts** attaches all the captions that you already wrote, styled and cut in the timeline, at once. The preview shows them with their real style. Their size can follow the distance of the target.
- A new text is a normal Premiere Pro text. Its words, font, colors and outline stay editable there, and it keeps following.
- PNG, JPEG and WebP images. They are normal clips in a free track above the video.
- A layer that is already in the timeline keeps its own animation. The Motion settings of titles and graphics are not touched.
- One track serves as many elements as you want. Each one can be moved again or removed.
- If the zoom or the track changes later, **Update All** puts the elements back in place.
- Preview images are made only while the panel is in use. Selecting a clip with the panel open in the background, behind another tab or minimized made them before.
- **Clear Cache**, at the top of the panel, shows the space they use and deletes all of them. Tracks are kept.
- The size of the media in the sequence is read from the clip, without a picture of the Program Monitor, when Premiere Pro offers it.
- Clicking the panel while another clip is opening no longer marks a target in the previous one.
- The tracking and its keyframes are the same.

### Orsted Quick Search 0.4.0
- A small gear next to the search field opens Settings, on macOS and Windows.

### Orsted Downloader 0.2.1
### Orsted Launcher 0.5.0
- About has the address of the website, [orsted.tools](https://orsted.tools).

## Before the first public release

Earlier versions were release candidates, made before the repository was public. Orsted Tracker was called Hosted Cursor until version 1.1.0. Its identifier and data folder kept that name, so that it updates in place.

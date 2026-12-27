# Development tools for macOS

| File | Use |
|---|---|
| `sync.sh` | Copies the shared files into the extensions. Run it after changing `packages/shared` |
| `brand.py` | Creates the logo and icon variants from the original |
| `cep.mjs`, `jsx.mjs` | Run code in an open panel, or in Premiere Pro, through the CEP debug port |
| `keys.swift`, `key.sh`, `front.sh`, `front.swift`, `winid.swift`, `clip.swift` | Real keys, clicks, front application, window position and clipboard for the tests inside Premiere Pro |

The tests in `packages/*/test*/*.mjs` control a real Premiere Pro. They need `PlayerDebugMode`, a `.debug` file with ports 8099 (Tracker), 8113 (Quick Search) and 8115 (Downloader), and the Swift tools compiled in `/tmp` as `okeys`, `frontapp`, `orsted-winid2` and `orsted-clip`:

```bash
swiftc tools/keys.swift -o /tmp/okeys
swiftc tools/front.swift -o /tmp/frontapp
swiftc tools/winid.swift -o /tmp/orsted-winid2
swiftc tools/clip.swift -o /tmp/orsted-clip
```

They refuse to act on a project whose name does not start with `ORSTED_`, and refuse to type when Premiere Pro is not in front. Save your work first anyway.

The Tracker test can also compare its keyframes with another version. Set `ORSTED_BASELINE` to a program that receives the path of a JSON file with the clip, the clicks and the camera, and prints the expected `[frame, x, y]` list.

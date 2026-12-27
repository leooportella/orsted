import os
import shutil

from . import names, system
from .errors import problem


def ready(base, *parts):
    if not system.writable(base):
        return None
    path = os.path.join(base, *parts)
    try:
        os.makedirs(path, exist_ok=True)
    except OSError:
        return None
    real = os.path.realpath(path)
    return path if system.writable(path) and (real + os.sep).startswith(os.path.realpath(base) + os.sep) else None


def folder(settings, project, mode, home=None):
    home = home or os.path.expanduser("~")
    kind = "Video" if mode == "video" else "Audio"
    place, why = settings.get("place", "project"), ""
    custom = settings.get("folder") or ""
    if place == "project":
        path = project if project and os.path.isabs(project) and os.path.isfile(project) else None
        got = ready(os.path.dirname(path), "Orsted Media", kind) if path else None
        if got:
            return {"folder": got, "place": "project", "note": ""}
        why = "The project folder cannot be written." if path else "No saved project is open."
    if place != "downloads" and custom:
        custom = custom.rstrip("/\\") if len(custom) > 3 else custom
        parent = os.path.dirname(custom)
        got = ready(custom, kind) or (ready(parent, os.path.basename(custom), kind) if os.path.isdir(parent) and parent != "/Volumes" else None)
        if got:
            return {"folder": got, "place": "custom", "note": why and why + " Saved in your custom folder."}
        why = "Your custom folder was not found."
    base = system.downloads(home)
    os.makedirs(base, exist_ok=True)
    got = ready(base, "Orsted", kind)
    if not got:
        raise problem("folder")
    return {"folder": got, "place": "downloads", "note": why and why + " Saved in Downloads."}


def free(path):
    while not os.path.exists(path):
        path = os.path.dirname(path)
    return shutil.disk_usage(path).free


def check_space(paths, needed):
    for p in {os.stat(q).st_dev: q for q in paths if os.path.exists(q)}.values():
        if free(p) < needed + (200 << 20):
            raise problem("space")


def deliver(source, target_folder, name, ext, hint=""):
    path = names.reserve(target_folder, name, ext, hint)
    part = os.path.join(target_folder, f".{os.path.basename(path)[:60]}.{os.getpid()}.part")
    try:
        try:
            system.swap(source, path)
        except OSError:
            shutil.copyfile(source, part)
            if os.path.getsize(part) != os.path.getsize(source):
                raise problem("space")
            system.swap(part, path)
            system.erase(source)
        os.chmod(path, 0o644)
    except BaseException as e:
        for p in (part, path):
            if os.path.exists(p) and (p == part or os.path.getsize(p) == 0):
                os.unlink(p)
        if isinstance(e, OSError):
            raise problem("space" if e.errno == 28 else "folder", str(e))
        raise
    return path

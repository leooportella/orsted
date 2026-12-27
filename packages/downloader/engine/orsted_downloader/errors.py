import re


class Problem(Exception):
    def __init__(self, code, message, detail=""):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail


TEXT = {
    "invalid": "That is not a link.",
    "unsupported": "This link is not supported. Use YouTube, TikTok or Instagram.",
    "unavailable": "This media is not available. It may have been removed.",
    "private": "This media is private or needs an account. Orsted only downloads public media.",
    "age": "This media is age-restricted and needs an account.",
    "region": "This media is not available in your region.",
    "live": "This is a live stream. Try again when it ends.",
    "drm": "This media is protected and cannot be downloaded.",
    "busy": "The site is limiting requests. Wait a few minutes and try again.",
    "network": "The connection was lost. Check your internet and try again.",
    "novideo": "This link has no video.",
    "nosound": "This video has no sound.",
    "space": "There is not enough free space to download this.",
    "folder": "The folder cannot be written. Choose another one in Settings.",
    "outdated": "The site changed something Orsted does not understand yet. Update the download engine in Settings > Advanced.",
    "process": "The media was downloaded but could not be converted.",
    "canceled": "Canceled.",
    "internal": "Something went wrong. Try again.",
}

RULES = [
    ("drm", r"\bDRM\b"),
    ("age", r"age.?restrict|confirm your age|inappropriate for some users"),
    ("busy", r"not a bot|HTTP Error 429|Too Many Requests|rate.?limit"),
    ("private", r"private|login|log in|sign in|members.?only|join this channel|requires payment|cookies|registered users|not granting access|empty media response"),
    ("region", r"your country|your location|geo.?restrict|region"),
    ("live", r"live event|livestream|live stream|is_live|will begin in|Premieres in|is currently live"),
    ("network", r"timed out|timeout|Temporary failure|Name or service|nodename nor servname|getaddrinfo|Connection (reset|refused|aborted)|Network is (unreachable|down)|Remote end closed|IncompleteRead|EOF occurred|Unable to connect|No route to host|WinError (1005\d|1006[0-5]|1100[1-4])|Failed to resolve|bytes read|more expected"),
    ("space", r"No space left|WinError (112|39)\b"),
    ("unavailable", r"IP address is blocked from accessing|unavailable|not available|removed|does not exist|deleted|terminated|HTTP Error 404|HTTP Error 410|No video could be found|There is no video|status code 0"),
    ("unsupported", r"Unsupported URL|No suitable extractor"),
    ("outdated", r"Unable to extract|Unable to download (webpage|API|JSON)|Requested format is not available|HTTP Error 403|nsig|challenge|JSONDecodeError|Failed to (parse|extract)|No video formats"),
]


def problem(code, detail=""):
    return Problem(code, TEXT[code], detail)


def classify(error):
    if isinstance(error, Problem):
        return error
    if isinstance(error, OSError) and error.errno == 28:
        return problem("space", str(error)[:600])
    s = re.sub(r"\x1b\[[0-9;]*m", "", str(error))
    for code, pattern in RULES:
        if re.search(pattern, s, re.I):
            return problem(code, s[:600])
    return problem("internal", f"{type(error).__name__}: {s[:600]}")

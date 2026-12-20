"""Turn a User-Agent string into something a person recognises: 'Chrome on Windows'.
Deliberately small: it only needs to tell someone which of their own devices this is."""
import re

_BROWSERS = [
    ("Edge", r"Edg(?:e|A|iOS)?/"), ("Opera", r"OPR/|Opera"), ("Firefox", r"Firefox/|FxiOS/"),
    ("Chrome", r"Chrome/|CriOS/"), ("Safari", r"Safari/"),
]
_SYSTEMS = [
    ("Android", r"Android"), ("iPhone", r"iPhone"), ("iPad", r"iPad"), ("Windows", r"Windows"),
    ("Mac", r"Mac OS X|Macintosh"), ("ChromeOS", r"CrOS"), ("Linux", r"Linux|X11"),
]


def describe_agent(ua: str, device: str = "") -> str:
    ua = ua or ""
    if "Electron/" in ua or device == "desktop":
        browser = "Desktop app"
    elif device == "mobile":
        browser = "Mobile app"
    else:
        browser = next((n for n, rx in _BROWSERS if re.search(rx, ua)), "Browser")
    system = next((n for n, rx in _SYSTEMS if re.search(rx, ua)), "")
    return f"{browser} on {system}" if system else browser

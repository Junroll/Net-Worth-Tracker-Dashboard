"""Finder layout consumed by dmgbuild. All positions are in points."""

from pathlib import Path

format = "UDZO"
files = [defines["app"]]  # noqa: F821
symlinks = {"Applications": "/Applications"}
icon = defines["icon"]  # noqa: F821
background = defines["background"]  # noqa: F821
window_rect = ((140, 140), (660, 420))
icon_locations = {Path(files[0]).name: (176, 215), "Applications": (484, 215)}
icon_size = 100
text_size = 14
# Leave extension visibility to Finder. SetFile would add metadata to the signed app.

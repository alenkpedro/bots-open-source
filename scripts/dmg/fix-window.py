#!/usr/bin/env python3 -I
"""Rewrites two records of the .DS_Store template. The window record (bwsp): exact size, no toolbar,
status bar, path bar or sidebar; Finder saved the size of the screen it opened on and has no
path-bar key. The icon-view record (icvp): the background colour behind the picture, matched to it.
Records change size, so each is rewritten in place inside its B-tree block (which has room).
   python3 -I fix-window.py DS_Store 660 428"""
import plistlib, struct, sys

path, w, h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
d = bytearray(open(path, "rb").read())
size_before = len(d)
# Buddy allocator: the offsets table says where each block starts and how big it is.
root_off = struct.unpack(">I", d[8:12])[0]
count = struct.unpack(">I", d[root_off + 4:root_off + 8])[0]
addrs = struct.unpack(f">{count}I", d[root_off + 12:root_off + 12 + 4 * count])
blocks = [((a & ~0x1F) + 4, 1 << (a & 0x1F)) for a in addrs]

def rewrite(tag, **changes):
    at = d.find(tag + b"blob")
    assert at > 0, f"no {tag.decode()} record"
    start, size = next((s, n) for s, n in blocks if s <= at < s + n)
    n = struct.unpack(">I", d[at + 8:at + 12])[0]
    new = dict(plistlib.loads(bytes(d[at + 12:at + 12 + n])), **changes)
    blob = plistlib.dumps(new, fmt=plistlib.FMT_BINARY)
    grow = len(blob) - n
    tail = d[at + 12 + n:start + size]
    assert grow <= 0 or tail.endswith(b"\0" * grow), "no room in the block"
    tail = tail[:len(tail) - grow] if grow > 0 else tail + b"\0" * (-grow)
    d[at + 8:start + size] = struct.pack(">I", len(blob)) + blob + tail
    return new

win = rewrite(b"bwsp", WindowBounds=f"{{{{240, 160}}, {{{w}, {h}}}}}", ShowStatusBar=False, ShowToolbar=False,
              ShowPathbar=False, ShowSidebar=False, ContainerShowSidebar=False, ShowTabView=False)
# The background's ground, #0a0a0b (the site's --bg). Finder draws the names in black over a
# picture whatever this colour is, which is why the background has a light pill under each name.
rewrite(b"icvp", backgroundColorRed=0.039, backgroundColorGreen=0.039, backgroundColorBlue=0.043)
assert len(d) == size_before
open(path, "wb").write(d)
print(win["WindowBounds"], "pathbar:", win["ShowPathbar"])

#!/usr/bin/env python3
"""Print the WCAG contrast ratio between two hex colors, and whether it passes AA.

Usage: python3 scripts/agency/contrast.py "#1d4733" "#d2b385"
"""
import sys


def luminance(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    channels = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    linear = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def ratio(a: str, b: str) -> float:
    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    r = ratio(sys.argv[1], sys.argv[2])
    body = "pass" if r >= 4.5 else "FAIL"
    large = "pass" if r >= 3 else "FAIL"
    print(f"{sys.argv[1]} on {sys.argv[2]}: {r:.2f}:1  body text {body}, large text and UI {large}")

#!/usr/bin/env python3
"""Build dist/ghostize-openai-plugin.zip for upload at platform.openai.com/plugins.

Standard library only. The same sources always produce the same bytes.
"""

import io
import json
import re
import struct
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "packages" / "openai-plugin"
OUTPUT = ROOT / "dist" / "ghostize-openai-plugin.zip"
SKILLS = ("citation-lint", "fact-lock", "watermark-scrub")

# Claims that OpenAI's academic-honesty policy, or our own scope for this listing, rules out.
FORBIDDEN = re.compile(
    r"humani[sz]|undetect|bypass|evad(?:e|ing)|evasion|(?:ai|gpt|llm)[ -]detect|detector|turnitin|gptzero|pangram"
    r"|plagiari|essay|homework|sounds? human",
    re.IGNORECASE,
)
MAX_LENGTHS = {"displayName": 30, "shortDescription": 30, "longDescription": 4000, "developerName": 80}


def collect() -> dict[str, bytes]:
    files = {name: (SOURCE / name).read_bytes() for name in ("plugin.json", "mcp.json")}
    for name in ("assets/icon.png", "assets/logo.png"):
        files[name] = (SOURCE / name).read_bytes()
    for skill in SKILLS:
        folder = ROOT / "skills" / skill
        for path in [folder / "SKILL.md", *sorted((folder / "scripts").glob("*.*"))]:
            files[f"skills/{skill}/{path.relative_to(folder).as_posix()}"] = path.read_bytes()
    return files


def problems(files: dict[str, bytes]) -> list[str]:
    found = []
    for name, data in files.items():
        if name.endswith(".png"):
            width, height = struct.unpack(">II", data[16:24])
            if width != height or not 48 <= width <= 4096:
                found.append(f"{name}: must be square, 48 to 4096 px; got {width}x{height}")
            continue
        for match in FORBIDDEN.finditer(data.decode("utf-8")):
            found.append(f"{name}: contains {match.group(0)!r}")
    plugin = json.loads(files["plugin.json"])
    interface = plugin["extensions"]["com.openai"]["interface"]
    for field, limit in MAX_LENGTHS.items():
        if not 0 < len(interface[field]) <= limit:
            found.append(f"plugin.json: {field} must be 1 to {limit} characters")
    prompts = interface["defaultPrompt"]
    if len(prompts) > 3 or any(len(prompt) > 128 for prompt in prompts):
        found.append("plugin.json: defaultPrompt allows 3 prompts of up to 128 characters")
    server = json.loads(files["mcp.json"])["mcpServers"]["ghostize"]
    if server["url"] != "https://ghostize.com/mcp" or server["extensions"]["com.openai"]["auth"] != {"type": "none"}:
        found.append("mcp.json: must point to https://ghostize.com/mcp without auth")
    return found


def main() -> int:
    files = collect()
    errors = problems(files)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in sorted(files):
            entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o644 << 16
            archive.writestr(entry, files[name])
    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_bytes(buffer.getvalue())
    print(f"{OUTPUT.relative_to(ROOT)}: {len(files)} files, {len(buffer.getvalue())} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())

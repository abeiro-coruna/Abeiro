"""Escribe en app/sw.js la lista de ficheros y una versión calculada de su contenido."""
import hashlib
import re
import sys
from pathlib import Path


def stamp(app: Path) -> str:
    files = sorted(
        p.relative_to(app).as_posix()
        for p in app.rglob("*")
        if p.is_file() and p.name != "sw.js" and not p.name.endswith(".txt")
    )
    digest = hashlib.sha256()
    for name in files:
        digest.update(name.encode())
        digest.update((app / name).read_bytes())
    version = digest.hexdigest()[:12]
    listed = ", ".join(f"'{name}'" for name in ["./", *files])
    worker = app / "sw.js"
    text = worker.read_text(encoding="utf-8")
    text = re.sub(r"const VERSION = '[^']*';", f"const VERSION = '{version}';", text)
    text = re.sub(r"const FILES = \[[^\]]*\];", f"const FILES = [{listed}];", text)
    worker.write_text(text, encoding="utf-8")
    return version


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "app"
    print("versión", stamp(target))

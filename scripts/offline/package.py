"""Build the Windows ZIP from a fresh dist. Requires Go 1.24+, Python 3.9+."""

import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DIST = ROOT / "dist"
GO = os.environ.get("GO", "go")
CLASSROOM = "InteractiveLab-classroom-c-win-x64.zip"
DIAGNOSTIC = "InteractiveLab-performance-cd-win-x64.zip"


def site_files():
    if not (DIST / "index.html").is_file() or DIST.is_symlink():
        raise SystemExit("Missing production dist. Run npm run build first.")
    for file in sorted(DIST.rglob("*")):
        if file.is_symlink():
            raise SystemExit(f"Unexpected symlink in production build: {file}")
        if file.is_dir() or file.name == ".DS_Store":
            continue
        if file.suffix.lower() not in {
            ".bin", ".css", ".glb", ".hdr", ".html", ".js", ".json",
            ".png", ".webp", ".wasm", ".svg", ".woff2", ".ico",
        } and file.name not in {"_headers", "_redirects", "healthz"}:
            raise SystemExit(f"Review unexpected file before packaging: {file}")
        yield file


def add(archive, name, data):
    # Stable metadata across time zones and host operating systems.
    info = zipfile.ZipInfo(name)
    info.create_system = 0
    info.external_attr = 0x20
    archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Output directory outside dist")
    parser.add_argument("--classroom", action="store_true", help="Launch directly into the full classroom catalogue")
    options = parser.parse_args()
    output = options.output.resolve()
    filename = CLASSROOM if options.classroom else DIAGNOSTIC
    flags = "-s -w" + (" -X main.startPath=/" if options.classroom else "")
    if output == DIST or DIST in output.parents:
        raise SystemExit("Choose an output directory outside dist.")
    files = list(site_files())
    output.mkdir(exist_ok=True, parents=True)
    env = dict(os.environ, GOOS="windows", GOARCH="amd64", CGO_ENABLED="0")
    goroot = Path(subprocess.check_output([GO, "env", "GOROOT"], cwd=HERE, text=True).strip())
    subprocess.run([GO, "test", "./..."], cwd=HERE, check=True)
    subprocess.run([GO, "vet", "./..."], env=env, cwd=HERE, check=True)
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        exe = Path(tmp) / "InteractiveLab.exe"
        subprocess.run(
            [GO, "build", "-trimpath", "-buildvcs=false", "-ldflags=" + flags, "-o", exe, "."],
            env=env, cwd=HERE, check=True,
        )
        path = Path(tmp) / filename
        with zipfile.ZipFile(path, "w") as archive:
            add(archive, exe.name, exe.read_bytes())
            text = (HERE / "README.txt").read_text(encoding="utf-8")
            if options.classroom:
                text = (HERE / "classroom.txt").read_text(encoding="utf-8") + "\n" + text
            add(archive, "README.txt", text.replace("\n", "\r\n").encode("utf-8-sig"))
            add(archive, "licenses/go.txt", (goroot / "LICENSE").read_bytes())
            add(archive, "licenses/three.txt", (ROOT / "node_modules/three/LICENSE").read_bytes())
            add(archive, "licenses/meshoptimizer.txt", (ROOT / "node_modules/meshoptimizer/LICENSE.md").read_bytes())
            for file in files:
                add(archive, "www/" + file.relative_to(DIST).as_posix(), file.read_bytes())
        with zipfile.ZipFile(path) as archive:
            bad_file = archive.testzip()
            if bad_file:
                raise SystemExit(f"Corrupt archive member: {bad_file}")
        path.replace(output / filename)
    result = output / filename
    digest = hashlib.sha256(result.read_bytes()).hexdigest()
    print(f"{len(files)} static files + Windows x64 launcher -> {result}")
    print(f"SHA256 {digest}")


if __name__ == "__main__":
    main()

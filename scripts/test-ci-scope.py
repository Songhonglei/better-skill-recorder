"""Verify event-specific diff ranges and the jobs selected for each change."""
import runpy
from pathlib import Path
from unittest.mock import patch

classify = runpy.run_path(str(Path(__file__).with_name("ci-scope.py")))["classify"]
for event, separator in (("push", ".."), ("pull_request", "...")):
    for paths, expected in (
        (["README.md"], (False, True, False)),
        (["website/site.js"], (False, True, True)),
        ([".github/workflows/pages.yml", "website/index.html", "README.md"], (False, True, True)),
        ([".github/workflows/pages.yml", "install.sh"], (True, True, True)),
        ([".github/workflows/portable.yml"], (True, False, False)),
        (["scripts/ci-scope.py"], (True, True, True)),
        (["src/Recorder.tsx"], (True, False, False)),
        (["install.sh"], (True, False, False)),
        (["package-lock.json"], (True, False, False)),
        ([".github/workflows/non-windows.yml"], (True, True, True)),
        (["docs/ADVANCED_SETTINGS.md", "common/app-settings.ts"], (True, True, False)),
        (["website/content.mjs", "package.json"], (True, True, True)),
    ):
        with patch("subprocess.check_output", return_value="\0".join(paths).encode()) as diff:
            assert classify("base", "head", event) == expected, (event, paths)
            assert "base" + separator + "head" in diff.call_args.args[0]
    print(f"{event} passed all 12 cases")

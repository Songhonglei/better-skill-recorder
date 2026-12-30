"""Classify push and PR diffs. Unknown paths and missing history run full checks."""
import os
import subprocess


def scope(files):
    site_files = {
        "scripts/build-website.mjs", "scripts/verify-website.py",
        ".github/workflows/pages.yml", "docs/AGENT_INSTALL.md",
    }
    site = any(f.startswith("website/") or f in site_files for f in files)
    docs = [
        f.startswith(("website/", "docs/")) or ("/" not in f and f.endswith(".md"))
        or f in site_files or f == "scripts/check-docs.py" for f in files
    ]
    shared = any(f in {
        ".github/workflows/non-windows.yml", "scripts/ci-scope.py", "scripts/test-ci-scope.py",
    } for f in files)
    return not all(docs), any(docs) or shared or site, shared or site


def classify(base, head, event):
    try:
        diff = base + ('...' if event == 'pull_request' else '..') + head
        paths = subprocess.check_output(['git', 'diff', '--no-renames', '--name-only', '-z', diff, '--'])
        return scope(os.fsdecode(paths).strip('\0').split('\0'))
    except subprocess.CalledProcessError:
        return True, True, True


if __name__ == '__main__':
    checks = classify(os.environ['BASE'], os.environ['HEAD_SHA'], os.environ['GITHUB_EVENT_NAME'])
    for name, enabled in zip(('app', 'docs', 'site'), checks):
        print(f'{name}={str(enabled).lower()}')

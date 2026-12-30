"""Check local Markdown links and static website references without network access."""
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit, unquote

paths = subprocess.check_output(['git', 'ls-files', '*.md', 'website/*.html'], text=True).splitlines()
errors = []
for name in paths:
    file = Path(name)
    if not file.is_file():
        continue
    text = re.sub(r'[\x60]{3}.*?[\x60]{3}', '', file.read_text(), flags=re.S)
    for link in re.findall(r'(?:\]\(|(?:href|src)=")([^\s")]+)', text):
        url = urlsplit(link)
        if url.scheme or url.netloc or not url.path or url.path.startswith('/'):
            continue
        if not (file.parent / unquote(url.path)).exists():
            errors.append(f'{name} → {link}')
if errors:
    raise SystemExit('\n'.join(errors))
print('Local documentation and site references passed')

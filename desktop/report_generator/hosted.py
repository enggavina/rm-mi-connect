"""Process a private report work directory supplied by the EM backend."""

import json
import subprocess
import sys
from pathlib import Path

from word import MAX_PDF, inspect, render_docx


def main():
    request = Path(sys.argv[1]).resolve(strict=True)
    template = (request / 'template.docx').read_bytes()
    if sys.argv[2] == 'inspect':
        print(json.dumps(inspect(template)))
        return
    if sys.argv[2] != 'render':
        raise ValueError('Operação inválida.')
    data = json.loads((request / 'values.json').read_text(encoding='utf-8'))
    docx = request / 'relatorio.docx'
    render_docx(template, data['spec'], data['values'], docx)
    subprocess.run(['/usr/bin/soffice', '-env:UserInstallation=' + (request / 'lo').as_uri(), '--headless',
                    '--nologo', '--norestore', '--nodefault', '--convert-to', 'pdf:writer_pdf_Export',
                    '--outdir', str(request), str(docx)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, check=True, timeout=48)
    pdf = request / 'relatorio.pdf'
    with pdf.open('rb') as file:
        if file.read(5) != b'%PDF-' or pdf.stat().st_size > MAX_PDF:
            raise ValueError('PDF inválido.')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit(1)

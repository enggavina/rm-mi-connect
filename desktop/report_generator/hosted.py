"""Process a private report work directory supplied by the EM backend."""

import hashlib
import json
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

from lxml import etree

from word import MAX_PDF, WORD_NS, inspect, render_docx


RUN_OUT_TEMPLATE = 'e9b663b6bb343a99f6c364f2676fda56eca1226fbab385291ac8e3ed052f1d06'
RUN_OUT_HEADINGS = {'INSPEÇÃO / INSPECTION', 'RUN OUT'}


def prepare_pdf_input(docx, template):
    if hashlib.sha256(template).hexdigest() != RUN_OUT_TEMPLATE:
        return docx
    # Word lays out these headings past their narrow legacy table cells.
    # Match that width in the LibreOffice input and keep the editable DOCX intact.
    conversion_input = docx.parent / 'pdf-input' / docx.name
    conversion_input.parent.mkdir()
    with ZipFile(docx) as source, ZipFile(conversion_input, 'w') as output:
        for member in source.infolist():
            payload = source.read(member)
            if member.filename == 'word/document.xml':
                document = etree.fromstring(payload)
                headings = set()
                for paragraph in document.iter(WORD_NS + 'p'):
                    label = ''.join(text.text or '' for text in paragraph.findall(f'{WORD_NS}r/{WORD_NS}t'))
                    if label in RUN_OUT_HEADINGS:
                        paragraph.find(f'{WORD_NS}pPr/{WORD_NS}ind').set(WORD_NS + 'right', '-600')
                        headings.add(label)
                if headings != RUN_OUT_HEADINGS:
                    raise ValueError('Cabeçalho da revisão Run Out não reconhecido.')
                payload = etree.tostring(document, encoding='UTF-8', xml_declaration=True, standalone=True)
            output.writestr(member, payload)
    return conversion_input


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
    pdf_input = prepare_pdf_input(docx, template)
    subprocess.run(['/usr/bin/soffice', '-env:UserInstallation=' + (request / 'lo').as_uri(), '--headless',
                    '--nologo', '--norestore', '--nodefault', '--convert-to', 'pdf:writer_pdf_Export',
                    '--outdir', str(request), str(pdf_input)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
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

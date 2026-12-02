"""Windows entry point for the report generator shared with the EM server."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'desktop'))
from report_generator.word import MAX_PDF, MAX_WORD, export_pdf, freeze_legacy_appearance, inspect, render_docx


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(2)
    try:
        export_pdf(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception:
        sys.exit(1)

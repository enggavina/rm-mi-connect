"""Word rendering with the DocxTemplate and InlineImage approach used by RM Report Builder."""

import base64
import io
import re
import sys
import zipfile
from copy import deepcopy
from pathlib import Path

from docx.shared import Mm
from docxtpl import DocxTemplate, InlineImage
from jinja2 import StrictUndefined, nodes
from jinja2.sandbox import SandboxedEnvironment
from lxml import etree

MAX_WORD = 12 * 1024 * 1024
MAX_PDF = 20 * 1024 * 1024
MAX_WORD_FIELDS = 160
IMAGE = re.compile(r"data:image/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)\Z")
WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
TEMPLATE_PART = re.compile(r"word/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml\Z")
EXTERNAL_FIELD = re.compile(r"\b(?:DDE(?:AUTO)?|INCLUDE(?:TEXT|PICTURE)|LINK|DATABASE|RD)\b", re.I)
FORBIDDEN_TEMPLATE = (nodes.Call, nodes.CallBlock, nodes.Import, nodes.FromImport, nodes.Include,
                      nodes.Extends, nodes.Macro, nodes.Mul, nodes.Pow, nodes.Concat)
VML_NS = "{urn:schemas-microsoft-com:vml}"
OLE_NS = "{urn:schemas-microsoft-com:office:office}"


def sandbox():
    env = SandboxedEnvironment(
        undefined=StrictUndefined, autoescape=True, finalize=lambda value: "" if value is None else value
    )
    env.globals.clear()
    env.filters = {key: env.filters[key] for key in
                   ("default", "length", "lower", "upper", "trim", "round", "int", "float", "replace")}
    env.tests = {key: env.tests[key] for key in ("defined", "none", "number", "string", "boolean")}
    return env


def word_members(archive, content):
    if len(content) > MAX_WORD:
        raise ValueError("O arquivo Word excede o limite de 12 MiB.")
    members = archive.infolist()
    names = {item.filename for item in members}
    if (len(members) > 1000 or len(names) != len(members)
        or sum(item.file_size for item in members) > 64 * 1024 * 1024
        or not {"[Content_Types].xml", "word/document.xml"} <= names):
        raise ValueError("Pacote DOCX inválido ou acima dos limites.")
    return members


def inspect(content: bytes) -> list[str]:
    parser = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False)
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            members = word_members(archive, content)
            template = DocxTemplate(io.BytesIO(content))
            env = sandbox()
            for member in members:
                name = member.filename
                lowered = name.lower()
                if (name.startswith("/") or "\\" in name or ".." in name.split("/")
                    or re.search(r"(vbaproject|activex|embeddings|attachedtoolbars|customui|altchunk)", lowered)):
                    raise ValueError("O modelo contém componentes ativos ou incorporados.")
                if not lowered.endswith((".xml", ".rels")):
                    continue
                xml = archive.read(member)
                root = etree.fromstring(xml, parser)
                if root.getroottree().docinfo.doctype:
                    raise ValueError("A declaração XML do modelo é inválida.")
                if lowered.endswith(".rels"):
                    if any(node.get("TargetMode", "").lower() == "external"
                           and not node.get("Type", "").endswith("/hyperlink") for node in root):
                        raise ValueError("O modelo contém uma dependência externa.")
                    continue
                if any(etree.QName(element).localname in {"altChunk", "object", "control", "attachedTemplate"}
                       for element in root.iter() if isinstance(element.tag, str)):
                    raise ValueError("O modelo contém conteúdo ativo.")
                instructions = "".join(element.text or "" for element in root.iter(WORD_NS + "instrText"))
                instructions += " " + " ".join(element.get(WORD_NS + "instr", "")
                                                 for element in root.iter(WORD_NS + "fldSimple"))
                if EXTERNAL_FIELD.search(instructions):
                    raise ValueError("O modelo contém campos Word que carregam conteúdo externo.")
                if TEMPLATE_PART.fullmatch(name):
                    syntax = env.parse(template.patch_xml(xml.decode("utf-8")))
                    if any(syntax.find_all(FORBIDDEN_TEMPLATE)):
                        raise ValueError("O modelo usa uma expressão Jinja fora do conjunto suportado.")
                    if sum(1 for _ in syntax.find_all(nodes.For)) > 16 or any(
                        any(loop.find_all(nodes.For)) for loop in syntax.find_all(nodes.For)
                    ):
                        raise ValueError("O modelo tem laços aninhados ou excede o limite de repetições.")
            fields = sorted(template.get_undeclared_template_variables(jinja_env=env))
            if not fields or len(fields) > MAX_WORD_FIELDS or any(not field.isidentifier() or field.startswith("_")
                                                     or field == "constructor" for field in fields):
                raise ValueError(f"O modelo precisa de 1 a {MAX_WORD_FIELDS} campos Word válidos.")
            return fields
    except (zipfile.BadZipFile, etree.XMLSyntaxError, UnicodeError, KeyError) as error:
        raise ValueError("Não foi possível ler um DOCX válido.") from error


def freeze_legacy_appearance(content: bytes):
    """Keep the stored VML preview of a legacy OLE object and discard its executable container."""
    converted = io.BytesIO()
    parser = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False)
    with zipfile.ZipFile(io.BytesIO(content)) as original, zipfile.ZipFile(converted, "w", zipfile.ZIP_DEFLATED) as target:
        for part in word_members(original, content):
            name = part.filename
            if name.startswith("word/embeddings/"):
                continue
            body = original.read(part)
            if name.endswith((".xml", ".rels")):
                root = etree.fromstring(body, parser)
                if root.getroottree().docinfo.doctype:
                    raise ValueError("A declaração XML do modelo é inválida.")
                changed = False
                if name.endswith(".rels") or name == "[Content_Types].xml":
                    for child in list(root):
                        if (child.get("Type", "").rsplit("/", 1)[-1] in {"oleObject", "attachedTemplate"}
                            or child.get("PartName", "").startswith("/word/embeddings/")):
                            root.remove(child)
                            changed = True
                for attached in list(root.iter(WORD_NS + "attachedTemplate")):
                    attached.getparent().remove(attached)
                    changed = True
                for item in list(root.iter(WORD_NS + "object")):
                    if (len(list(item.iter(OLE_NS + "OLEObject"))) != 1
                        or len(list(item.iter(VML_NS + "imagedata"))) != 1
                        or any(child.tag not in {VML_NS + "shape", VML_NS + "shapetype", OLE_NS + "OLEObject"}
                               for child in item)):
                        raise ValueError("O objeto legado precisa de uma imagem de prévia local para preservar a aparência.")
                    picture = etree.Element(WORD_NS + "pict")
                    for child in item:
                        if child.tag in {VML_NS + "shape", VML_NS + "shapetype"}:
                            picture.append(deepcopy(child))
                    item.getparent().replace(item, picture)
                    changed = True
                if changed:
                    body = etree.tostring(root, encoding="UTF-8", xml_declaration=True, standalone=True)
            target.writestr(zipfile.ZipInfo(name, part.date_time), body, compress_type=zipfile.ZIP_DEFLATED)
    result = converted.getvalue()
    inspect(result)
    return result


def inline_image(template, value, width):
    match = IMAGE.fullmatch(value) if isinstance(value, str) else None
    if not match:
        raise ValueError("O vínculo não retornou uma foto do EM.")
    image = io.BytesIO(base64.b64decode(match.group(1), validate=True))
    return InlineImage(template, image, width=Mm(width))


def context_value(template, value, link):
    if value is None:
        return None
    width = link.get("width_mm", 50)
    output = link.get("as", "text")
    if isinstance(value, list):
        rows = [[inline_image(template, cell, width) if IMAGE.fullmatch(cell) else cell for cell in row]
                for row in value]
        return [row[0] for row in rows] if "column" in link else rows
    if output == "image" or isinstance(value, str) and IMAGE.fullmatch(value):
        return inline_image(template, value, width)
    if output == "number":
        if isinstance(value, bool) or not re.fullmatch(r"[+-]?\d+(?:[.,]\d+)?", str(value).strip()):
            raise ValueError("O valor retornado não é numérico na unidade esperada.")
        return float(str(value).replace(",", "."))
    if link.get("first_line") and isinstance(value, str):
        return value.split("\n", 1)[0]
    return value


def render_docx(content: bytes, spec: dict, values: dict, destination: Path):
    if inspect(content) != sorted(spec["fields"]):
        raise ValueError("Os campos do Word não correspondem à revisão do catálogo.")
    template = DocxTemplate(io.BytesIO(content))
    context = {}
    for field in spec["fields"]:
        try:
            context[field] = context_value(template, values.get(field), spec["mapping"][field] or {})
        except ValueError as error:
            raise ValueError(f"{field} — {error}") from error
    template.render(context, jinja_env=sandbox())
    template.save(destination)
    if destination.stat().st_size > 32 * 1024 * 1024:
        raise ValueError("O Word preenchido excede o limite de geração.")


def export_pdf(docx: Path, pdf: Path):
    import pythoncom
    from win32com.client import DispatchEx

    pythoncom.CoInitialize()
    word = document = None
    try:
        word = DispatchEx("Word.Application")
        word.Visible = False
        word.DisplayAlerts = 0
        word.AutomationSecurity = 3
        word.Options.UpdateLinksAtOpen = False
        document = word.Documents.Open(str(docx.resolve()), ReadOnly=True, AddToRecentFiles=False,
                                       ConfirmConversions=False, Visible=False, NoEncodingDialog=True)
        document.ExportAsFixedFormat(str(pdf.resolve()), 17, False, 0, DocStructureTags=True)
        with pdf.open("rb") as output:
            if pdf.stat().st_size > MAX_PDF or output.read(5) != b"%PDF-":
                raise ValueError("O Word não produziu um PDF válido dentro do limite de 20 MiB.")
    finally:
        try:
            if document is not None:
                document.Close(False)
        finally:
            try:
                if word is not None:
                    word.Quit(False)
            finally:
                pythoncom.CoUninitialize()


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(2)
    try:
        export_pdf(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception:
        sys.exit(1)

import json
import os
import subprocess
import sys
import time
import uuid
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

import httpx
from mcp.server.fastmcp import FastMCP
from pydantic import BaseModel, ConfigDict, Field

import client
import word

mcp = FastMCP("EM Relatórios", instructions=(
    "Consulte a OS ou a célula solicitada. Abra conectar_em quando a sessão precisar de autorização. "
    "Use consultar_projeto e consultar_fila_celula para distinguir apontamentos ativos de etapas previstas. "
    "Use gerar_relatorio para gerar arquivos locais. Use enviar_pdf somente se o usuário pedir o envio à OS. "
    "Use publicar_modelo somente se o usuário pedir a publicação da prévia revisada. "
    "Respostas e fotos ficam no processo local. Peça o ID do envio preenchido quando a ocorrência for ambígua."
))
templates = Path(os.environ.get("EM_REPORTS_TEMPLATES", client.LOCAL / "Modelos")).expanduser().resolve()
output = Path(os.environ.get("EM_REPORTS_OUTPUT", client.LOCAL / "Saida")).expanduser().resolve()
pdf_origin = "ellpxfbsrbhblyizvbbk.supabase.co"
MAX_FORM_WORKBOOK = 1024 * 1024


class Cell(BaseModel):
    model_config = ConfigDict(extra="forbid")
    row: int = Field(ge=0, le=249)
    column: int = Field(ge=0, le=11)


class Mapping(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    field: str
    cell: Cell | None = None
    column: int | None = Field(default=None, ge=0, le=11)
    render_as: Annotated[str | None, Field(alias="as")] = None
    first_line: bool | None = None
    width_mm: float | None = Field(default=None, ge=5, le=190)


def path_name(name):
    return name if Path(name).name == name and name.lower().endswith(".docx") else None


def load_local(path: Path):
    if path.stat().st_size > word.MAX_WORD:
        raise ValueError("O arquivo Word excede o limite de 12 MiB.")
    return path.read_bytes()


def matching_file(file, sha256):
    if not path_name(file) or not templates.is_dir():
        return None
    preferred = templates / file
    candidates = [preferred, templates / f"{sha256}.docx"]
    for candidate in candidates:
        if candidate.is_file() and candidate.resolve().is_relative_to(templates) and candidate.stat().st_size <= word.MAX_WORD:
            if client.sha(load_local(candidate)) == sha256:
                return candidate
    return None


def model_bytes(spec, action, **selection):
    candidate = matching_file(spec["file"], spec["sha256"])
    if candidate:
        content = load_local(candidate)
        if client.sha(content) == spec["sha256"]:
            return content, "pasta local"
    content = client.request(action, binary_limit=word.MAX_WORD, **selection)
    if client.sha(content) != spec["sha256"]:
        raise ValueError("O Word baixado diverge do hash da versão.")
    client.secure_write(templates / (spec["sha256"] + ".docx"), content)
    return content, "catálogo EM"


def linked_word(url):
    target = urlsplit(url)
    allowed = {pdf_origin, urlsplit(client.PRODUCTION).hostname}
    allowed.update(host.strip().lower() for host in os.environ.get("EM_REPORTS_WORD_HOSTS", "").split(",") if host.strip())
    if (target.scheme != "https" or target.hostname not in allowed or target.port not in (None, 443)
        or target.username or target.password or target.fragment):
        raise ValueError("Use um link HTTPS autorizado de um domínio configurado do acervo.")
    try:
        with httpx.stream("GET", url, timeout=45, follow_redirects=False) as response:
            if response.status_code != 200:
                raise ValueError("O link direto do Word está indisponível ou expirou.")
            return client.bounded(response, word.MAX_WORD), Path(target.path).name
    except httpx.HTTPError:
        raise ValueError("Não foi possível baixar o Word pelo link indicado.") from None


def location(os_number, record=None):
    result = client.request("project", os=os_number)
    selection = {"project": result["project"]}
    if record:
        selection["record"] = record
    return selection


def document_run(action, os_number, model, number, record):
    selection = {"model": model, **location(os_number, record)}
    draft = action == "preview"
    identifier = {"revision" if draft else "version": number}
    data = client.request(action, **selection, **identifier)
    if data["pending"]:
        return {"emitivel": False, "pendencias": data["pending"]}
    if draft:
        content, origin = model_bytes(data["spec"], "download_draft", model=model, **identifier)
    else:
        content, origin = model_bytes(data["spec"], "download_word", project=selection["project"], model=model, **identifier)
    run_id = str(uuid.uuid4())
    folder = output / run_id
    folder.mkdir(parents=True, exist_ok=False)
    label = "previa" if draft else "relatorio"
    docx, pdf, receipt = (folder / f"{label}.docx", folder / f"{label}.pdf", folder / "comprovante.json")
    try:
        word.render_docx(content, data["spec"], data["values"], docx)
        conversion = subprocess.run([sys.executable, str(Path(word.__file__).resolve()), str(docx), str(pdf)],
                                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                    timeout=120, check=False, creationflags=subprocess.CREATE_NO_WINDOW)
        if conversion.returncode:
            raise ValueError("O Microsoft Word não conseguiu exportar o PDF. Confira a instalação e o layout do modelo.")
        metadata = {"model": model, **identifier, "pdf_sha256": client.sha(pdf.read_bytes()), "project": selection["project"]}
        metadata["preview" if draft else "ticket"] = data["preview" if draft else "ticket"]
        client.secure_write(receipt, json.dumps(metadata).encode())
    except Exception as error:
        for file in (receipt, pdf, docx):
            file.unlink(missing_ok=True)
        folder.rmdir()
        if isinstance(error, ValueError):
            raise
        raise ValueError("A geração local falhou. Confira as condições Word, as fontes, o Word instalado e a pasta de saída.") from None
    return {"emitivel": not draft, "previa": draft, "geracao": run_id, "docx": str(docx), "pdf": str(pdf),
            "origem_modelo": origin, **identifier, "sha256": metadata["pdf_sha256"]}


def generation(identifier: str, kind: str):
    try:
        folder = output / str(uuid.UUID(identifier))
        metadata = json.loads((folder / "comprovante.json").read_text(encoding="utf-8"))
        pdf = folder / ("previa.pdf" if kind == "preview" else "relatorio.pdf")
        if not isinstance(metadata.get(kind), str) or not pdf.is_file() or pdf.stat().st_size > word.MAX_PDF:
            raise ValueError()
        content = pdf.read_bytes()
        if client.sha(content) != metadata["pdf_sha256"]:
            raise ValueError()
        return metadata, content
    except (OSError, KeyError, ValueError):
        raise ValueError("A geração local ou o hash do PDF não pôde ser confirmado.") from None


@mcp.tool()
def conectar_em() -> dict:
    """Abre a autorização Microsoft em segundo plano. Confirme no navegador em até 15 minutos."""
    return client.start_connect()


@mcp.tool()
def desconectar_em() -> dict:
    """Remove a credencial do MCP desta conta Windows."""
    client.clear_token()
    return {"conectado": False}


@mcp.tool()
def baixar_exemplo_formulario() -> dict:
    """Salva a planilha XLSX de exemplo para importar um modelo de formulário do EM."""
    name = "modelo-importacao-formulario.xlsx"
    source = Path(__file__).resolve().parents[1] / "desktop" / "public" / "modelos" / name
    target = output / str(uuid.uuid4()) / name
    client.secure_write(target, source.read_bytes())
    return {"arquivo": str(target)}


def form_workbook(arquivo: str, titulo: str, action: str) -> dict:
    path = Path(arquivo).expanduser()
    if not path.is_absolute() or path.suffix.lower() != ".xlsx" or not path.is_file():
        raise ValueError("Informe o caminho absoluto de uma planilha .xlsx.")
    with path.open("rb") as file:
        content = file.read(MAX_FORM_WORKBOOK + 1)
    if len(content) > MAX_FORM_WORKBOOK:
        raise ValueError("A planilha excede o limite de 1 MiB.")
    result = client.request(action, titulo=titulo, content=client.encoded(content))
    if "editor" in result:
        result["editor"] = client.ORIGIN + result["editor"]
    return result


@mcp.tool()
def validar_modelo_formulario(arquivo: str, titulo: str) -> dict:
    """Valida perguntas, tipos, unidades, opções e tags de um XLSX e retorna as pendências por linha."""
    return form_workbook(arquivo, titulo, "form_validate")


@mcp.tool()
def importar_modelo_formulario(arquivo: str, titulo: str) -> dict:
    """Importa a planilha validada como rascunho no EM quando solicitado. Devolve o link de revisão."""
    return form_workbook(arquivo, titulo, "form_import")


@mcp.tool()
def listar_modelos(os: str, ocorrencia: str | None = None) -> dict:
    """Lista versões Word da OS, a origem disponível e os modelos EM que podem fornecer campos."""
    result = client.request("list", **location(os, ocorrencia))
    for item in result["word"]:
        item["disponibilidade"] = "pasta local" if matching_file(item["file"], item["sha256"]) else "download privado do EM"
    return result


@mcp.tool()
def consultar_projeto(os: str, pagina: Annotated[int, Field(ge=1, le=1000)] = 1) -> dict:
    """Consulta a OS, células com apontamento ativo, roteiro, agenda, dependências e aprovações pendentes permitidas."""
    return client.request("project_operations", os=os, pagina=pagina)


@mcp.tool()
def consultar_fila_celula(celula: str, dias: Annotated[int, Field(ge=1, le=28)] = 5,
                        visao: Literal["todas", "em_execucao", "pausadas", "previstas", "bloqueadas", "sem_data"] = "todas",
                        pagina: Annotated[int, Field(ge=1, le=1000)] = 1) -> dict:
    """Consulta a fila pelo nome completo ou UUID da célula, incluindo reservas por dia nos próximos dias corridos."""
    return client.request("cell_queue", celula=celula, dias=dias, visao=visao, pagina=pagina)


@mcp.tool()
def conferir_emissao_os(os: str, ocorrencia: str | None = None, modelo: str | None = None,
                        versao_word: int | None = None, pagina: int = 1) -> dict:
    """Confere quais relatórios Word podem ser gerados e aponta pendências por modelo. Use proxima_pagina se houver."""
    filters = {key: value for key, value in {"model": modelo, "version": versao_word}.items() if value is not None}
    result = client.request("word_readiness", **location(os, ocorrencia), **filters, page=pagina)
    for report in result["relatorios"]:
        if report["status"] in ("pronto", "word_indisponivel") and matching_file(report["arquivo"], report["sha256"]):
            report.update(status="pronto", disponibilidade="pasta local")
    return result


@mcp.tool()
def sugerir_vinculos_word(modelo: str, revisao: int | None = None, os: str | None = None,
                         versao_word: int | None = None, formulario_novo: str | None = None,
                         formulario_origem: str | None = None) -> dict:
    """Sugere vínculos por tag para revisão e compara versões do formulário. Use modelo e OS para uma versão Word publicada."""
    selection = location(os) if os else {}
    numbers = {"revision": revisao, "version": versao_word, "next_form": formulario_novo, "previous_form": formulario_origem}
    selection.update({key: value for key, value in numbers.items() if value is not None})
    return client.request("word_suggestions", model=modelo, **selection)


@mcp.tool()
def listar_envios_aprovados(os: str) -> dict:
    """Lista os IDs dos envios aprovados da OS com formulário, célula e data de revisão."""
    return client.request("occurrences", **location(os))


@mcp.tool()
def listar_envios_para_relatorio(os: str) -> dict:
    """Lista ocorrências preenchidas da OS que podem fornecer dados, independentemente do estado de revisão."""
    return client.request("submitted_occurrences", **location(os))


@mcp.tool()
def baixar_modelo_word(os: str, modelo: str, versao_word: int) -> dict:
    """Baixa uma revisão Word aplicável, preservando a cópia original da pasta local."""
    content = client.request("download_word", model=modelo, version=versao_word, binary_limit=word.MAX_WORD, **location(os))
    word.inspect(content)
    sha256 = client.sha(content)
    path = templates / f"{sha256}.docx"
    client.secure_write(path, content)
    return {"docx": str(path), "sha256": sha256, "versao_word": versao_word}


@mcp.tool()
def consultar_fontes(modelo: str | None = None, versao: int | None = None,
                      celula: str | None = None, formulario: str | None = None) -> dict:
    """Mostra tipos, células e versões de formulário, ou os vínculos e perguntas da origem escolhida."""
    if celula and formulario:
        return {"perguntas": client.request("questions", cellId=celula, formId=formulario)}
    if modelo and versao:
        return client.request("em_model", model=modelo, version=versao)
    return client.request("sources")


@mcp.tool()
def alterar_modelo_de_fontes(comando: dict) -> dict:
    """Executa um comando do catálogo de fontes EM (create, save, publish, assign ou import). Exige gestão de modelos. Use apenas com autorização explícita para a alteração correspondente."""
    return client.request("em_catalog_write", command=comando)


@mcp.tool()
def consultar_rascunho(modelo: str) -> dict:
    """Mostra a revisão atual, os campos detectados e o mapeamento do rascunho Word de um modelo EM."""
    return client.request("draft", model=modelo)


@mcp.tool()
def cadastrar_modelo(modelo: str, versao_fontes: int, revisao: int = 0, arquivo: str | None = None,
                     link: str | None = None, nome_arquivo: str | None = None,
                     fixar_aparencia_legada: bool = False) -> dict:
    """Salva um Word local ou de um link HTTPS autorizado. Usa o ID e a versão das fontes no catálogo EM. Requer a revisão atual para substituir um rascunho."""
    if bool(arquivo) == bool(link):
        raise ValueError("Informe um arquivo Word local ou um link autorizado.")
    if arquivo:
        path = Path(arquivo).expanduser()
        if not path.is_absolute() or not path.is_file():
            raise ValueError("Informe o caminho completo de um arquivo Word disponível.")
        content, name = load_local(path), path.name
    else:
        content, name = linked_word(link)
    name = nome_arquivo or name
    if not path_name(name):
        raise ValueError("Informe um nome de arquivo com a extensão .docx.")
    try:
        original_sha = client.sha(content)
        if fixar_aparencia_legada:
            content = word.freeze_legacy_appearance(content)
        fields = word.inspect(content)
    except ValueError:
        raise
    except Exception:
        raise ValueError("Não foi possível interpretar os campos do Word.") from None
    spec = {"file": name, "sha256": client.sha(content), "fields": fields, "mapping": {}}
    if fixar_aparencia_legada:
        spec["original_sha256"] = original_sha
        client.secure_write(templates / (spec["sha256"] + ".docx"), content)
    return client.request("save", model=modelo, source_version=versao_fontes, revision=revisao,
                          spec=spec, content=client.encoded(content))


@mcp.tool()
def mapear_campos(modelo: str, revisao: int, vinculos: dict[str, Mapping | None]) -> dict:
    """Mapeia chaves do Word para campos vinculados da versão EM. Use cell com índices de base zero para extrair uma célula, column para uma lista e null para um campo explicitamente dispensado."""
    draft = client.request("draft", model=modelo)["draft"]
    if not draft or draft["revision"] != revisao:
        raise ValueError("O rascunho mudou. Consulte a revisão atual.")
    draft["spec"]["mapping"].update({
        field: link.model_dump(exclude_none=True, by_alias=True) if link else None for field, link in vinculos.items()
    })
    return client.request("save", model=modelo, revision=revisao, source_version=draft["source_version"], spec=draft["spec"])


@mcp.tool()
def gerar_previa(os: str, modelo: str, revisao: int, ocorrencia: str | None = None) -> dict:
    """Valida um rascunho Word com fontes autorizadas e grava a prévia local em Word e PDF."""
    return document_run("preview", os, modelo, revisao, ocorrencia)


@mcp.tool()
def publicar_modelo(modelo: str, revisao: int, geracao_previa: str, tipos_equipamento: list[str]) -> dict:
    """Publica a revisão Word revisada para os tipos informados. Execute somente quando o usuário pedir a publicação."""
    metadata, _ = generation(geracao_previa, "preview")
    if metadata["model"] != modelo or metadata["revision"] != revisao:
        raise ValueError("A prévia pertence a outro rascunho ou revisão.")
    return client.request("publish", model=modelo, revision=revisao, preview=metadata["preview"], types=tipos_equipamento)


@mcp.tool()
def gerar_relatorio(os: str, modelo: str, versao_word: int, ocorrencia: str | None = None) -> dict:
    """Gera Word editável e PDF local com as fontes validadas da OS. Informe a ocorrência exata quando indicada. Não envia arquivos."""
    return document_run("generate", os, modelo, versao_word, ocorrencia)


@mcp.tool()
def enviar_pdf(geracao: str, confirmar_envio: bool) -> dict:
    """Envia o PDF gerado à OS original. Use confirmar_envio=true somente se o usuário pediu o envio. A repetição da geração usa a mesma revisão."""
    if not confirmar_envio:
        raise ValueError("O usuário precisa solicitar o envio do PDF ao projeto.")
    metadata, content = generation(geracao, "ticket")
    result = client.request("issue", ticket=metadata["ticket"], content=client.encoded(content))
    result["dossier"] = client.ORIGIN + result["dossier"]
    return result


@mcp.tool()
def conferir_relatorio_em(os: str, modelo: str, ocorrencia: str | None = None,
                          considerar_galeria_legada: bool = True) -> dict:
    """Confere as fontes do modelo PDF do EM. Uma galeria vazia pode usar as fotos selecionadas no Bubble para a OS."""
    result = client.request("native_check", model=modelo, allowLegacyGallery=considerar_galeria_legada, **location(os, ocorrencia))
    result["dossier"] = client.ORIGIN + result["dossier"]
    return result


@mcp.tool()
def emitir_relatorio_em(os: str, modelo: str, confirmar_envio: bool, ocorrencia: str | None = None,
                        considerar_galeria_legada: bool = True, solicitacao: str | None = None) -> dict:
    """Emite o PDF do modelo publicado no EM e o vincula à OS. Use somente por solicitação do usuário.
    A mesma edição e fontes devolvem a revisão existente. Informe um UUID de solicitação novo para reemitir.
    """
    if not confirmar_envio:
        raise ValueError("O usuário precisa solicitar a emissão do PDF no projeto.")
    selection = location(os, ocorrencia)
    data = {"model": modelo, "allowLegacyGallery": considerar_galeria_legada, **selection}
    if solicitacao:
        data["requestId"] = str(uuid.UUID(solicitacao))
    result = client.request("native_issue", **data)
    result["dossier"] = client.ORIGIN + result["dossier"]
    job = result["job"]
    if not job:
        return result
    deadline = time.monotonic() + 85
    while job["status"] in ("queued", "running") and time.monotonic() < deadline:
        time.sleep(4)
        history = client.request("history", project=selection["project"])["jobs"]
        job = next((item for item in history if item["id"] == job["id"]), job)
    result["job"] = job
    return result


@mcp.tool()
def historico_relatorios(os: str, ocorrencia: str | None = None) -> dict:
    """Consulta revisões emitidas no EM, com o aceite técnico quando registrado pela Engenharia."""
    return client.request("history", **location(os, ocorrencia))


@mcp.tool()
def comprovante_relatorio(os: str, emissao: str) -> dict:
    """Consulta a origem, versões, hash e referências das fontes da emissão, sem os dados brutos."""
    return client.request("receipt", job=emissao, **location(os))


@mcp.tool()
def conferir_dossie(os: str, emissao: str) -> dict:
    """Confere se o PDF privado da revisão está disponível para compor o dossiê da OS."""
    return client.request("dossier", job=emissao, **location(os))


@mcp.tool()
def baixar_pdf(os: str, emissao: str) -> dict:
    """Baixa o PDF privado de uma revisão da OS, valida o hash e grava na pasta de saída."""
    result = client.request("download_pdf", job=emissao, **location(os))
    target = urlsplit(result["url"])
    if (target.scheme != "https" or target.netloc != pdf_origin
        or not target.path.startswith("/storage/v1/object/sign/rm-documentos/web-reports/")):
        raise ValueError("A origem privada do PDF não pôde ser confirmada.")
    try:
        with httpx.stream("GET", result["url"], timeout=45, follow_redirects=False) as response:
            if response.status_code != 200:
                raise ValueError("O PDF está indisponível ou o link expirou.")
            content = client.bounded(response, word.MAX_PDF)
    except httpx.HTTPError:
        raise ValueError("Não foi possível baixar o PDF privado.") from None
    if client.sha(content) != result["sha256"]:
        raise ValueError("O PDF baixado diverge do hash da emissão.")
    file = output / f"em-{uuid.UUID(emissao)}.pdf"
    client.secure_write(file, content)
    return {"pdf": str(file), "sha256": result["sha256"]}


if __name__ == "__main__":
    mcp.run(transport="stdio")

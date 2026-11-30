import { isBlankPdf, type Schema, type Template } from '@pdfme/common';
import { image, text } from '@pdfme/schemas';
import { getDynamicLayoutForText } from '@pdfme/schemas/texts';
import { reportFont } from './definition';

const columnGap = 5;
const rowGap = 4;
const captionGap = 2;
const captionStyle = {
  ...text.propPanel.defaultSchema, name: '', fontName: reportFont, fontSize: 9, lineHeight: 1.3,
  verticalAlignment: 'top' as const, overflow: 'expand' as const, height: 4,
};

export async function layOutReportPhotoGrids(template: Template, input: Readonly<Record<string, string>>) {
  const basePdf = template.basePdf;
  if (!isBlankPdf(basePdf) || !template.schemas.some(page => page.some(block => block.photoGrid === true))) {
    return { template, inputs: [input] };
  }

  const existingNames = new Set([...template.schemas.flat(), ...(basePdf.staticSchema ?? [])].map(block => block.name));
  const values = { ...input };
  const pages: Schema[][] = [];
  const cache = new Map<string | number, unknown>();
  const [top, , bottom] = basePdf.padding;
  const pageEnd = basePdf.height - bottom;
  let nextField = 0;
  function place(page: Schema[], block: Schema, value: string) {
    let name: string;
    do { name = `Foto do anexo ${++nextField}`; } while (existingNames.has(name));
    page.push({ ...block, name, readOnly: false });
    values[name] = value;
  }

  for (const schemaPage of template.schemas) {
    const grid = schemaPage.find(block => block.photoGrid === true);
    if (!grid) { pages.push(schemaPage); continue; }
    // prepareReport already checked the rows and the two cell types.
    const rows = JSON.parse(values[grid.name] || '[]') as [caption: string, photo: string][];
    delete values[grid.name];
    let page = schemaPage.filter(block => block !== grid);
    pages.push(page);
    let y = grid.position.y;
    let onPage = 0;
    const width = (grid.width - columnGap) / 2;
    const photoHeight = grid.height;
    function nextPage() {
      if (page.length) { page = []; pages.push(page); }
      y = top;
      onPage = 0;
    }
    function drawCard(x: number, cardWidth: number, caption: string, photo: string, height: number, expand: boolean) {
      if (photo) place(page, { ...image.propPanel.defaultSchema, position: { x, y }, width: cardWidth, height: photoHeight }, photo);
      place(page, { ...captionStyle, position: { x, y: y + photoHeight + captionGap }, width: cardWidth,
        height, overflow: expand ? 'expand' : 'visible' }, caption);
    }

    for (let i = 0; i < rows.length;) {
      const pair = rows.slice(i, i + 2);
      const captionHeights = await Promise.all(pair.map(async ([caption]) => {
        const schema = { ...captionStyle, width };
        const measured = await getDynamicLayoutForText(caption, { schema, basePdf, options: {}, _cache: cache });
        return measured.heights.reduce((sum, height) => sum + height, 1);
      }));
      const rowHeight = photoHeight + captionGap + Math.max(...captionHeights);
      if (rowHeight > pageEnd - top) {
        // Let PDFme paginate unusually long captions at full width with the original photo first.
        nextPage();
        const [caption, photo] = rows[i++];
        drawCard(grid.position.x, grid.width, caption, photo, 4, true);
        if (i < rows.length) nextPage();
        continue;
      }
      if (onPage === 2 || y + rowHeight > pageEnd) nextPage();
      pair.forEach(([caption, photo], index) => drawCard(grid.position.x + index * (width + columnGap),
        width, caption, photo, captionHeights[index], false));
      y += rowHeight + rowGap;
      onPage++;
      i += pair.length;
    }
  }

  return { template: { ...template, schemas: pages }, inputs: [values] };
}

/**
 * 작은 xlsx 작성기 — 새 패키지 없이 질문지 엑셀(src/lib/questionSheet.ts)을 만든다(2026-12-09 결정: 라이브러리 추가 대신 직접 작성).
 *
 * 되는 것: 시트 여러 장 · 글자/숫자/수식(캐시 값 포함) 칸 · 정해 둔 서식 몇 가지(XlsxStyle) · 열 너비 · 행 높이 · 틀 고정 · 자동 필터 ·
 * 병합. 글자는 inlineStr로 써서 sharedStrings가 없다. zip은 압축 없이(store) 묶는다 — 질문지 수십 행이라 크기는 문제가 아니고,
 * 압축 라이브러리를 들이지 않는다. 화면 · 서버 · 스크립트 어디서나 쓰는 순수 모듈이다(DOM · node 모듈 없음).
 */

/** 정해 둔 서식. 번호는 styles.xml의 cellXfs 순서와 같다(STYLE_INDEX). */
export type XlsxStyle =
  | 'title' // 굵게 14pt
  | 'label' // 굵게(왼쪽 이름 칸)
  | 'text' // 보통
  | 'wrap' // 보통 · 줄바꿈 · 위 맞춤
  | 'section' // 굵게 · 강조색 글자
  | 'head' // 머리글: 흰 굵은 글자 · 짙은 바탕 · 줄바꿈 · 가운데
  | 'int' // 정수
  | 'pct' // 백분율 0.0%
  | 'dec' // 소수 둘째 자리
  | 'center' // 가운데
  | 'totalLabel' // 굵게 · 연한 바탕
  | 'totalInt' // 굵게 · 연한 바탕 · 정수
  | 'totalPct' // 굵게 · 연한 바탕 · 백분율
  | 'note' // 회색 작은 글자 · 줄바꿈

const STYLE_ORDER: XlsxStyle[] = ['text', 'title', 'label', 'wrap', 'section', 'head', 'int', 'pct', 'dec', 'center', 'totalLabel', 'totalInt', 'totalPct', 'note']
const STYLE_INDEX = new Map(STYLE_ORDER.map((s, i) => [s, i + 1])) // 0번은 기본 서식

export type XlsxValue = string | number | boolean | null

export interface XlsxCell {
  /** 수식이면 캐시 값(엑셀이 다시 계산하기 전에 보이는 값). */
  v: XlsxValue
  /** '=' 없이 쓴다. */
  f?: string
  s?: XlsxStyle
}

export type XlsxRow = (XlsxCell | XlsxValue | undefined)[]

export interface XlsxSheet {
  name: string
  /** 1행부터. 빈 행은 [] 또는 undefined. */
  rows: (XlsxRow | undefined)[]
  /** 열 너비(문자 수). 앞에서부터 A, B, … */
  cols?: number[]
  /** 1부터 세는 행 번호 → 높이(pt). */
  rowHeights?: Record<number, number>
  /** 틀 고정 — 왼쪽 열 수 · 위 행 수. */
  freeze?: { cols: number; rows: number }
  /** 'A1:Q63' 꼴. */
  autoFilter?: string
  /** 'A40:F40' 꼴. */
  merges?: string[]
}

/** 0부터 세는 열 번호 → 'A' · 'AB'. */
export function colName(i: number): string {
  let n = i + 1
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/** XML 글자 — 특수 문자와 XML이 못 담는 제어 문자를 걷는다. */
export function xmlText(s: string): string {
  return s
    // eslint-disable-next-line no-control-regex -- XML 1.0이 허용하지 않는 제어 문자(탭 · 줄바꿈 제외)를 지운다
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 엑셀 시트 이름 규칙: 31자 이하, []:*?/\ 없음. */
function sheetName(s: string): string {
  return s.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet'
}

/** 엑셀 칸 하나에 담을 수 있는 글자 수(32,767자). */
const CELL_MAX = 32767

function cellXml(ref: string, raw: XlsxCell | XlsxValue | undefined): string {
  if (raw === undefined) return ''
  const cell: XlsxCell = raw !== null && typeof raw === 'object' ? raw : { v: raw }
  const s = cell.s ? ` s="${STYLE_INDEX.get(cell.s)}"` : ''
  const f = cell.f ? `<f>${xmlText(cell.f)}</f>` : ''
  const v = cell.v
  if (v === null || v === '') {
    if (!f && !s) return ''
    return f ? `<c r="${ref}"${s} t="str">${f}<v></v></c>` : `<c r="${ref}"${s}/>`
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return `<c r="${ref}"${s}/>`
    return `<c r="${ref}"${s}>${f}<v>${v}</v></c>`
  }
  if (typeof v === 'boolean') return `<c r="${ref}"${s} t="b">${f}<v>${v ? 1 : 0}</v></c>`
  const text = xmlText(v.length > CELL_MAX ? v.slice(0, CELL_MAX) : v)
  if (f) return `<c r="${ref}"${s} t="str">${f}<v>${text}</v></c>`
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`
}

function sheetXml(sh: XlsxSheet): string {
  const parts: string[] = []
  parts.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')
  parts.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">')
  if (sh.freeze && (sh.freeze.cols > 0 || sh.freeze.rows > 0)) {
    const { cols, rows } = sh.freeze
    const top = `${colName(cols)}${rows + 1}`
    const pane = cols > 0 && rows > 0 ? 'bottomRight' : cols > 0 ? 'topRight' : 'bottomLeft'
    const split = `${cols > 0 ? ` xSplit="${cols}"` : ''}${rows > 0 ? ` ySplit="${rows}"` : ''}`
    parts.push(`<sheetViews><sheetView workbookViewId="0"><pane${split} topLeftCell="${top}" activePane="${pane}" state="frozen"/><selection pane="${pane}" activeCell="${top}" sqref="${top}"/></sheetView></sheetViews>`)
  } else {
    parts.push('<sheetViews><sheetView workbookViewId="0"/></sheetViews>')
  }
  parts.push('<sheetFormatPr defaultRowHeight="15"/>')
  if (sh.cols?.length) {
    parts.push('<cols>' + sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>')
  }
  parts.push('<sheetData>')
  sh.rows.forEach((row, ri) => {
    const r = ri + 1
    const h = sh.rowHeights?.[r]
    const cells = (row ?? []).map((c, ci) => cellXml(`${colName(ci)}${r}`, c)).join('')
    if (!cells && h === undefined) return
    parts.push(`<row r="${r}"${h !== undefined ? ` ht="${h}" customHeight="1"` : ''}>${cells}</row>`)
  })
  parts.push('</sheetData>')
  if (sh.autoFilter) parts.push(`<autoFilter ref="${sh.autoFilter}"/>`)
  if (sh.merges?.length) parts.push(`<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`)
  parts.push('<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>')
  parts.push('</worksheet>')
  return parts.join('')
}

const FONT = 'Malgun Gothic'

function stylesXml(): string {
  // 글꼴: 0 기본 · 1 굵게 14 · 2 굵게 · 3 굵게 강조색 · 4 흰 굵게 · 5 회색 작게
  const fonts = [
    `<font><sz val="10"/><name val="${FONT}"/><family val="2"/></font>`,
    `<font><b/><sz val="14"/><name val="${FONT}"/><family val="2"/></font>`,
    `<font><b/><sz val="10"/><name val="${FONT}"/><family val="2"/></font>`,
    `<font><b/><sz val="10"/><color rgb="FF2348B7"/><name val="${FONT}"/><family val="2"/></font>`,
    `<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="${FONT}"/><family val="2"/></font>`,
    `<font><sz val="9"/><color rgb="FF687284"/><name val="${FONT}"/><family val="2"/></font>`,
  ]
  // 채우기: 0 · 1은 엑셀 예약(none · gray125), 2 짙은 머리글, 3 연한 합계
  const fills = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1F2433"/><bgColor indexed="64"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EDFA"/><bgColor indexed="64"/></patternFill></fill>',
  ]
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>', '<border><left/><right/><top/><bottom style="thin"><color rgb="FFD9DEE8"/></bottom><diagonal/></border>']
  // 숫자 서식: 164 = 0.0%
  const numFmts = '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts>'
  type Xf = { font: number; fill?: number; border?: number; numFmt?: number; align?: string }
  const xf: Record<XlsxStyle, Xf> = {
    text: { font: 0, align: '<alignment vertical="top"/>' },
    title: { font: 1 },
    label: { font: 2, align: '<alignment vertical="top"/>' },
    wrap: { font: 0, border: 1, align: '<alignment vertical="top" wrapText="1"/>' },
    section: { font: 3 },
    head: { font: 4, fill: 2, align: '<alignment horizontal="center" vertical="center" wrapText="1"/>' },
    int: { font: 0, numFmt: 1, border: 1, align: '<alignment horizontal="center" vertical="top"/>' },
    pct: { font: 0, numFmt: 164, border: 1, align: '<alignment horizontal="center" vertical="top"/>' },
    dec: { font: 0, numFmt: 2, border: 1, align: '<alignment horizontal="center" vertical="top"/>' },
    center: { font: 0, border: 1, align: '<alignment horizontal="center" vertical="top"/>' },
    totalLabel: { font: 2, fill: 3, border: 1 },
    totalInt: { font: 2, fill: 3, numFmt: 1, border: 1, align: '<alignment horizontal="center"/>' },
    totalPct: { font: 2, fill: 3, numFmt: 164, border: 1, align: '<alignment horizontal="center"/>' },
    note: { font: 5, align: '<alignment vertical="top" wrapText="1"/>' },
  }
  const xfXml = (x: Xf) =>
    `<xf numFmtId="${x.numFmt ?? 0}" fontId="${x.font}" fillId="${x.fill ?? 0}" borderId="${x.border ?? 0}" xfId="0"` +
    `${x.numFmt ? ' applyNumberFormat="1"' : ''} applyFont="1"${x.fill ? ' applyFill="1"' : ''}${x.border ? ' applyBorder="1"' : ''}` +
    (x.align ? ` applyAlignment="1">${x.align}</xf>` : '/>')
  const cellXfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>', ...STYLE_ORDER.map((s) => xfXml(xf[s]))]
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    numFmts +
    `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
    `<fills count="${fills.length}">${fills.join('')}</fills>` +
    `<borders count="${borders.length}">${borders.join('')}</borders>` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${cellXfs.length}">${cellXfs.join('')}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'
  )
}

function workbookXml(sheets: XlsxSheet[]): string {
  const names = sheets.map((s) => sheetName(s.name))
  const defined = sheets
    .map((s, i) => (s.autoFilter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${names[i].replace(/'/g, "''")}'!${absRange(s.autoFilter)}</definedName>` : ''))
    .join('')
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<bookViews><workbookView/></bookViews><sheets>' +
    names.map((n, i) => `<sheet name="${xmlText(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
    '</sheets>' +
    (defined ? `<definedNames>${defined}</definedNames>` : '') +
    '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'
  )
}

function absRange(ref: string): string {
  return ref
    .split(':')
    .map((p) => p.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2'))
    .join(':')
}

function contentTypesXml(n: number): string {
  const sheets = Array.from({ length: n }, (_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheets +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    '</Types>'
  )
}

const ROOT_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
  '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
  '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
  '</Relationships>'

function workbookRels(n: number): string {
  const sheets = Array.from({ length: n }, (_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets +
    `<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>'
  )
}

function coreXml(title: string, createdIso: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${xmlText(title)}</dc:title><dc:creator>Web4AI Brand AEO</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${createdIso}</dcterms:created>` +
    '</cp:coreProperties>'
  )
}

const APP_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Web4AI Brand AEO</Application></Properties>'

// ── zip(store) ──────────────────────────────────────────────────────────────

let CRC_TABLE: Uint32Array | null = null
function crc32(data: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      CRC_TABLE[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** 파일들을 압축 없이 zip으로 묶는다(이름은 UTF-8, 날짜는 1980-01-01 고정 — 같은 입력이면 같은 바이트). */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const crc = crc32(f.data)
    const size = f.data.length
    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true) // UTF-8 이름
    lv.setUint16(8, 0, true) // store
    lv.setUint16(10, 0, true) // 시각
    lv.setUint16(12, 0x21, true) // 1980-01-01
    lv.setUint32(14, crc, true)
    lv.setUint32(18, size, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, name.length, true)
    lv.setUint16(28, 0, true)
    local.set(name, 30)
    const central = new Uint8Array(46 + name.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0x21, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(42, offset, true)
    central.set(name, 46)
    locals.push(local, f.data)
    centrals.push(central)
    offset += local.length + size
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  const all = [...locals, ...centrals, end]
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0))
  let p = 0
  for (const part of all) {
    out.set(part, p)
    p += part.length
  }
  return out
}

/** 시트들로 .xlsx 바이트를 만든다. createdIso는 문서 속성의 만든 시각(ISO, 초까지). */
export function buildXlsx(sheets: XlsxSheet[], opts: { title: string; createdIso: string }): Uint8Array<ArrayBuffer> {
  if (sheets.length === 0) throw new Error('시트가 없습니다')
  const enc = new TextEncoder()
  const file = (name: string, text: string) => ({ name, data: enc.encode(text) })
  return zipStore([
    file('[Content_Types].xml', contentTypesXml(sheets.length)),
    file('_rels/.rels', ROOT_RELS),
    file('docProps/core.xml', coreXml(opts.title, opts.createdIso.replace(/\.\d+Z$/, 'Z'))),
    file('docProps/app.xml', APP_XML),
    file('xl/workbook.xml', workbookXml(sheets)),
    file('xl/_rels/workbook.xml.rels', workbookRels(sheets.length)),
    file('xl/styles.xml', stylesXml()),
    ...sheets.map((s, i) => file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s))),
  ])
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

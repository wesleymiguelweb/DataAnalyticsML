export function csvCell(value: unknown): string {
  const text = value == null
    ? ''
    : typeof value === 'number'
      ? value.toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 20 })
      : String(value)
  // Neutraliza fórmula de planilha (=, +, -, @), mesmo depois de espaços ou caracteres de controle (\p{Cc}).
  const safe = /^[\s\p{Cc}]*[=+\-@]/u.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

export function downloadCsv(
  rows: Array<Array<unknown>>,
  fileName: string,
  delimiter = ';',
): void {
  const contents = `\ufeff${rows.map((row) => row.map(csvCell).join(delimiter)).join('\r\n')}\r\n`
  const blob = new Blob([contents], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

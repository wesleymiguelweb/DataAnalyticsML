import { type ImportProfile, type MappingField } from './types'

export const suggestedFieldMapping = (profile: ImportProfile, fields: MappingField[]) => {
  const allowed = new Set(fields.map((field) => field.key))
  const mapping: Record<string, string> = {}
  profile.columns.forEach((column) => {
    if (column.suggested_field && allowed.has(column.suggested_field) && !mapping[column.suggested_field]) {
      mapping[column.suggested_field] = column.name
    }
  })
  return mapping
}

import { type ImportProfile, type MappingField } from './types'

export function ColumnMappingEditor({
  profile,
  fields,
  mapping,
  onChange,
}: {
  profile: ImportProfile
  fields: MappingField[]
  mapping: Record<string, string>
  onChange: (mapping: Record<string, string>) => void
}) {
  return (
    <div className="column-map">
      {fields.map((field) => (
        <label key={field.key}>
          <span>{field.label}{field.required && <b> obrigatório</b>}</span>
          <select
            value={mapping[field.key] ?? ''}
            onChange={(event) => onChange({ ...mapping, [field.key]: event.target.value })}
          >
            <option value="">Não mapear</option>
            {profile.headers.map((header) => (
              <option
                key={header}
                value={header}
                disabled={Object.entries(mapping).some(([key, value]) => key !== field.key && value === header)}
              >
                {header}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  )
}

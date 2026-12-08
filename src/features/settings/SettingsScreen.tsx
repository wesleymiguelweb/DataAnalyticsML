import { useNavigate, useParams } from 'react-router'
import { pathOf } from '../../app/navigation'
import { SettingsView, type SettingsSection } from './SettingsView'

const SECTIONS: SettingsSection[] = ['margem', 'custos', 'ads', 'full', 'flex', 'importacao', 'empresa', 'sistema']

/** A seção aberta vive no endereço (/dados/configuracoes/ads): dá para favoritar, e o F5 não perde a seção. */
export function SettingsScreen({ onNavigate }: { onNavigate: (view: string) => void }) {
  const navigate = useNavigate()
  const { secao } = useParams()
  const section = SECTIONS.find((item) => item === secao) ?? 'margem'
  return (
    <SettingsView
      section={section}
      onSection={(next) => navigate(`${pathOf('settings')}/${next}`)}
      onNavigate={onNavigate}
    />
  )
}

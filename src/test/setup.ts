import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

// Teto de espera dos `findBy*`/`waitFor`. O padrão (1 s) é curto para telas grandes no jsdom: com a máquina sob pressão
// de memória o teste falhava por tempo, não por conteúdo. Aumenta o teto; nenhuma asserção fica mais fraca.
configure({ asyncUtilTimeout: 4000 })

afterEach(() => cleanup())

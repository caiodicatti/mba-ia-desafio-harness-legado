// G2: lint sem erro e sem warning (o gate roda com --max-warnings 0).
// Cobre todo o TypeScript de api/ e web/. Nenhuma pasta de código fica de fora.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', 'kit-gates/**', 'harness/**', 'blackbox/**', 'scripts/**', '.balcao/**'],
  },
  {
    // Comentários eslint-disable não têm efeito: supressão não é saída para violação.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
  },
  {
    files: ['api/**/*.ts', 'web/**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // Parâmetro com prefixo _ pode sobrar (ex.: o 4º argumento do error handler do Express).
      // Variáveis, imports e erros de catch sem uso continuam proibidos, com ou sem _.
      '@typescript-eslint/no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'all' }],
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': true, 'ts-ignore': true, 'ts-nocheck': true, 'ts-check': false }],
    },
  },
)

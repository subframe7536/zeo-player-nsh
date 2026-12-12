import { subfLint, FILES_TEST } from '@subf/config/oxlint'

export default subfLint(
  {
    ignorePatterns: ['website'],
    rules: {
      // The NSH runtime has no structuredClone (see AGENTS.md)
      'unicorn/prefer-structured-clone': 'off',
      // Small closures inside TSX components rely on the reactive scope; hoisting them hurts readability
      'unicorn/consistent-function-scoping': 'off',
      'node/no-top-level-await': 'error',
    },
  },
  {
    // CLI scripts use the console as their output channel
    files: ['scripts/**'],
    rules: { 'no-console': 'off' },
  },
  {
    files: [...FILES_TEST, 'tests/*'],
    rules: {
      'no-console': 'off',
      'no-await-in-loop': 'off',
    },
  },
)

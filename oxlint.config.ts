import { subfLint } from '@subf/config/oxlint'

export default subfLint(
  {
    ignorePatterns: ['website'],
    rules: {
      // NSH 运行时没有 structuredClone(见 AGENTS.md)
      'unicorn/prefer-structured-clone': 'off',
      // TSX 组件内的小闭包依赖响应式作用域,提到外层反而更难读
      'unicorn/consistent-function-scoping': 'off',
      'node/no-top-level-await': 'error',
    },
  },
  {
    // 命令行脚本以 console 作为输出通道
    files: ['scripts/**'],
    rules: { 'no-console': 'off' },
  },
)

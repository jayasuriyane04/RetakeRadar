import js from '@eslint/js';
import globals from 'globals';

export default [
  js.configs.recommended,
  {
    files: ['src/**/*.{js,jsx}', 'tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.node },
    },
    rules: {
      // JSX identifiers are not tracked without the React plugin.
      'no-unused-vars': ['error', { varsIgnorePattern: '^(React|[A-Z])', ignoreRestSiblings: true }],
    },
  },
];

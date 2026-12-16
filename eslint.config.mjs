import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'release/**/*', 'src/**/*', 'electron/**/*', 'e2e/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];

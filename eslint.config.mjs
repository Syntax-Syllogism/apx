import salesforce from '@salesforce/dev-scripts/sfEslintConfig';
import sfPlugin from 'eslint-plugin-sf-plugin';

export default [
  ...salesforce,
  ...sfPlugin.configs.recommended,
  { rules: { 'header/header': 'off' } },
  {
    files: ['src/commands/**/*.ts'],
    // ApxCommand extends SfCommand and preserves apx's shared CLI error mapping.
    rules: { 'sf-plugin/only-extend-SfCommand': 'off' },
  },
];

import { FlatCompat } from '@eslint/eslintrc';
import { defineConfig, globalIgnores } from 'eslint/config';

// Next.js 15's eslint-config-next is an eslintrc config; FlatCompat loads it into flat config.
const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

export default defineConfig([
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      // Concore config is server-only. A NEXT_PUBLIC_CONCORE_* variable would ship it to the browser.
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.object.name='process'][object.property.name='env'][property.name=/^NEXT_PUBLIC_(CONCORE|AUTH0)/]",
          message: 'Concore and Auth0 settings must stay on the server. Do not use NEXT_PUBLIC_CONCORE_* / NEXT_PUBLIC_AUTH0_* variables.',
        },
      ],
    },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Generated or vendored: never hand-edited, never linted.
    'src/server/concore/generated/**',
    'src/bamboo/**',
    // AWS CDK app with its own package.json and tsconfig (npm --prefix infra run typecheck).
    'infra/**',
  ]),
]);
